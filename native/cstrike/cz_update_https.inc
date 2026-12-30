#include <arpa/inet.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>
#include "cz_update_ca.inc"
#include "cz_update_version.h"

#define UPDATE_URL "https://updates.5chech.uk/cs"
#define UPDATE_RELEASES "https://github.com/5chech/CS-3DS-Edition/releases"
enum { UP_IDLE, UP_CHECKING, UP_CURRENT, UP_AVAILABLE, UP_FAILED, UP_IN_MATCH, UP_CLOSING };
enum { UP_SOCKET=-1, UP_THREAD=-2, UP_INVALID=-3, UP_WIFI=-4, UP_OFFLINE=-5 };
static struct {
    Thread thread;
    int canceled, code;
    long http;
    size_t length;
    char body[128];
} updateRequest;

/* Accept MAJOR.MINOR.PATCH, optionally followed by -beta or -beta.N. */
static int UpdateNumber(const char **cursor)
{
    const char *p=*cursor;
    int number=0, digits=0;
    while (*p>='0' && *p<='9') {
        if (++digits>4) return -1;
        number=10*number+*p++-'0';
    }
    *cursor=p;
    return digits ? number : -1;
}

static int ParseUpdateVersion(const char *p,int parts[5])
{
    for (int i=0;i<3;++i) {
        parts[i]=UpdateNumber(&p);
        if (parts[i]<0) return 0;
        if (i<2 && *p++!='.') return 0;
    }
    parts[3]=1; parts[4]=0;
    if (!*p) return 1;
    if (strncmp(p,"-beta",5)!=0) return 0;
    p+=5;
    parts[3]=0;
    if (*p=='.') {
        ++p;
        parts[4]=UpdateNumber(&p);
        if (parts[4]<0) return 0;
    }
    return *p==0;
}

static int CompareUpdateVersions(const char *remote,const char *local)
{
    int a[5],b[5];
    if (!ParseUpdateVersion(remote,a) || !ParseUpdateVersion(local,b)) return -2;
    for (int i=0;i<5;++i)
        if (a[i]!=b[i]) return a[i]>b[i] ? 1 : -1;
    return 0;
}

static int UpdateAborted(void *unused,curl_off_t a,curl_off_t b,curl_off_t c,curl_off_t d)
{
    (void)unused; (void)a; (void)b; (void)c; (void)d;
    return __atomic_load_n(&updateRequest.canceled,__ATOMIC_RELAXED);
}

static size_t UpdateReceive(char *data,size_t size,size_t count,void *unused)
{
    (void)unused;
    size_t freeBytes=sizeof(updateRequest.body)-1-updateRequest.length;
    if (size && count>freeBytes/size) return 0;
    size_t bytes=size*count;
    memcpy(updateRequest.body+updateRequest.length,data,bytes);
    updateRequest.length+=bytes;
    return bytes;
}

static CURLcode UpdateCurl(CURL *curl)
{
    struct curl_blob ca={(void*)updateRoots,sizeof(updateRoots)-1,CURL_BLOB_NOCOPY};
    CURLcode code;
#define UP_SET(option,value) do { code=curl_easy_setopt(curl,option,value); if (code) return code; } while (0)
    UP_SET(CURLOPT_URL,UPDATE_URL);
    UP_SET(CURLOPT_PROTOCOLS_STR,"https");
    UP_SET(CURLOPT_FOLLOWLOCATION,0L);
    UP_SET(CURLOPT_PROXY,"");
    UP_SET(CURLOPT_IPRESOLVE,(long)CURL_IPRESOLVE_V4);
    UP_SET(CURLOPT_HTTP_VERSION,(long)CURL_HTTP_VERSION_1_1);
    UP_SET(CURLOPT_SSLVERSION,(long)CURL_SSLVERSION_TLSv1_2);
    UP_SET(CURLOPT_SSL_VERIFYPEER,1L);
    UP_SET(CURLOPT_SSL_VERIFYHOST,2L);
    UP_SET(CURLOPT_CAINFO_BLOB,&ca);
    UP_SET(CURLOPT_NOSIGNAL,1L);
    UP_SET(CURLOPT_CONNECTTIMEOUT_MS,5000L);
    UP_SET(CURLOPT_TIMEOUT_MS,9000L);
    UP_SET(CURLOPT_MAXFILESIZE_LARGE,(curl_off_t)(sizeof(updateRequest.body)-1));
    UP_SET(CURLOPT_WRITEFUNCTION,UpdateReceive);
    UP_SET(CURLOPT_NOPROGRESS,0L);
    UP_SET(CURLOPT_XFERINFOFUNCTION,UpdateAborted);
#undef UP_SET
    code=curl_easy_perform(curl);
    curl_easy_getinfo(curl,CURLINFO_RESPONSE_CODE,&updateRequest.http);
    return code;
}

/* 1 when a well-known address answers. They are given as numbers, so no name has to be looked up,
 * and either of the two is enough. Called only after the check itself failed. */
static int UpdateOnline(void)
{
    static const char *const addresses[]={"1.1.1.1","8.8.8.8"};
    for (unsigned i=0;i<sizeof(addresses)/sizeof(addresses[0]);++i) {
        const int s=socket(AF_INET,SOCK_STREAM,0);
        if (s<0) return 0;
        struct sockaddr_in to;
        memset(&to,0,sizeof(to));
        to.sin_family=AF_INET;
        to.sin_port=htons(443);
        to.sin_addr.s_addr=inet_addr(addresses[i]);
        fcntl(s,F_SETFL,fcntl(s,F_GETFL,0)|O_NONBLOCK);
        int answered=connect(s,(struct sockaddr *)&to,sizeof(to))==0;
        if (!answered && (errno==EINPROGRESS || errno==EWOULDBLOCK || errno==EAGAIN)) {
            struct pollfd wait={.fd=s,.events=POLLOUT};
            for (int tries=0;tries<12 && !UpdateAborted(NULL,0,0,0,0);++tries) {
                const int ready=poll(&wait,1,250);
                if (!ready) continue;
                int error=0;
                socklen_t size=sizeof(error);
                answered=ready>0 && !(wait.revents&(POLLERR|POLLHUP)) &&
                    (getsockopt(s,SOL_SOCKET,SO_ERROR,&error,&size) || !error);
                break;
            }
        }
        close(s);
        if (answered) return 1;
        if (UpdateAborted(NULL,0,0,0,0)) return 1;
    }
    return 0;
}

static void DownloadUpdateVersion(void *unused)
{
    (void)unused;
    if (UpdateAborted(NULL,0,0,0,0)) return;
    if (acInit()==0) {
        u32 status=0, wifi=1;
        Result result=ACU_GetStatus(&status);
        // 0 when the console holds no connection to an access point, such as after a wrong password
        if (R_FAILED(ACU_GetWifiStatus(&wifi))) wifi=1;
        acExit();
        if ((!result && status==1) || !wifi) { updateRequest.code=UP_WIFI; return; }
    }
    updateRequest.code=curl_global_init(CURL_GLOBAL_DEFAULT);
    if (updateRequest.code) return;
    CURL *curl=curl_easy_init();
    updateRequest.code=curl ? UpdateCurl(curl) : CURLE_OUT_OF_MEMORY;
    if (curl) curl_easy_cleanup(curl);
    curl_global_cleanup();
    // A server that cannot be reached and a console that is not online fail alike.
    if ((updateRequest.code==CURLE_COULDNT_RESOLVE_HOST || updateRequest.code==CURLE_COULDNT_CONNECT ||
         updateRequest.code==CURLE_OPERATION_TIMEDOUT || updateRequest.code==CURLE_SEND_ERROR ||
         updateRequest.code==CURLE_RECV_ERROR) && !updateRequest.http && !UpdateOnline())
        updateRequest.code=UP_OFFLINE;
}

int CZUI_UpdateNetworkBusy(void)
{
    return updateRequest.thread!=NULL;
}

