/* Initial New 3DS environment probe. No engine/game code is loaded here. */
#include <3ds.h>
#include <errno.h>
#include <math.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <sys/stat.h>

#ifndef CZ3DS_BUILD_ID
#define CZ3DS_BUILD_ID "probe-unversioned"
#endif

static FILE *log_file;
static bool log_failed;
static int log_open_error;
static char log_path[160] = "unavailable";
static unsigned long samples;
static int minimum[7], maximum[7];

static void log_event(const char *format, ...)
{
    if (!log_file) return;
    va_list args;
    fprintf(log_file, "time_ms=%llu ", (unsigned long long)osGetTime());
    va_start(args, format);
    vfprintf(log_file, format, args);
    va_end(args);
    fputc('\n', log_file);
    if (fflush(log_file) != 0 || ferror(log_file)) log_failed = true;
}

static bool make_directory(const char *name)
{
    if (mkdir(name, 0777) == 0) return true;
    if (errno != EEXIST) return false;
    struct stat info;
    return stat(name, &info) == 0 && S_ISDIR(info.st_mode);
}

static void open_log(void)
{
    /* Default libctru app initialization mounts SD before main(). */
    if (!make_directory("sdmc:/3ds") || !make_directory("sdmc:/3ds/cz3ds")) {
        log_open_error = errno;
        return;
    }
    for (unsigned i = 0; i < 100; ++i) {
        snprintf(log_path, sizeof(log_path), "sdmc:/3ds/cz3ds/probe-%llu-%u.log",
            (unsigned long long)osGetTime(), i);
        struct stat info;
        if (stat(log_path, &info) == 0) continue;
        if (errno != ENOENT) { log_open_error = errno; return; }
        log_file = fopen(log_path, "w");
        if (!log_file) log_open_error = errno;
        return;
    }
    log_open_error = EEXIST;
}

static void memory_snapshot(const char *phase)
{
    log_event("phase=%s app_region_size=%lu app_region_free=%lu linear_allocator_free=%lu",
        phase, (unsigned long)osGetMemRegionSize(MEMREGION_APPLICATION),
        (unsigned long)osGetMemRegionFree(MEMREGION_APPLICATION),
        (unsigned long)linearSpaceFree());
}

static void record_ranges(circlePosition circle, circlePosition cstick, angularRate gyro)
{
    const int values[7] = { circle.dx, circle.dy, cstick.dx, cstick.dy, gyro.x, gyro.y, gyro.z };
    for (unsigned i = 0; i < 7; ++i) {
        if (!samples || values[i] < minimum[i]) minimum[i] = values[i];
        if (!samples || values[i] > maximum[i]) maximum[i] = values[i];
    }
    ++samples;
}

static void input_summary(const char *phase, u32 observed_buttons)
{
    static const char *names[7] = { "circle_x", "circle_y", "cstick_x", "cstick_y", "gyro_roll_raw", "gyro_pitch_raw", "gyro_yaw_raw" };
    log_event("phase=%s samples=%lu observed_buttons=0x%08lx", phase, samples, (unsigned long)observed_buttons);
    for (unsigned i = 0; i < 7; ++i)
        log_event("range=%s minimum=%d maximum=%d", names[i], minimum[i], maximum[i]);
}

int main(void)
{
    /* Log before graphics: a graphics-init crash can still leave a useful last phase. */
    open_log();
    log_event("phase=main_enter build_id=%s compiled=%s_%s", CZ3DS_BUILD_ID, __DATE__, __TIME__);
    log_event("phase=graphics_begin");
    gfxInitDefault();
    gfxSet3D(false);
    consoleInit(GFX_TOP, NULL);
    log_event("phase=graphics_ready");

    bool new3ds = false;
    const Result model_result = APT_CheckNew3DS(&new3ds);
    const bool supported = R_SUCCEEDED(model_result) && new3ds;
    log_event("phase=model apt_result=0x%08lx new3ds=%d supported=%d",
        (unsigned long)(uint32_t)model_result, new3ds, supported);
    memory_snapshot("initial_memory");
    bool speedup = false, gyro_enabled = false, coefficient_valid = false;
    float gyro_coefficient = 0.0f;
    Result gyro_result = 0, coefficient_result = 0;
    if (supported) {
        osSetSpeedupEnable(true);
        speedup = true; /* This API returns void; record the request only. */
        log_event("phase=speedup requested=1 actual_clock_unverified=1");
        log_event("phase=gyro_begin");
        gyro_result = HIDUSER_EnableGyroscope();
        gyro_enabled = R_SUCCEEDED(gyro_result);
        if (gyro_enabled) {
            coefficient_result = HIDUSER_GetGyroscopeRawToDpsCoefficient(&gyro_coefficient);
            coefficient_valid = R_SUCCEEDED(coefficient_result) && isfinite(gyro_coefficient) && gyro_coefficient > 0.0f;
        }
        log_event("phase=gyro_ready enable_result=0x%08lx coefficient_attempted=%d coefficient_result=0x%08lx coefficient=%f coefficient_valid=%d",
            (unsigned long)(uint32_t)gyro_result, gyro_enabled, (unsigned long)(uint32_t)coefficient_result,
            gyro_coefficient, coefficient_valid);
    }
    u64 last_display = 0, last_heartbeat = osGetTime();
    u32 observed_buttons = 0;
    log_event("phase=input_loop_begin");
    while (aptMainLoop()) {
        hidScanInput();
        const u32 down = hidKeysDown(), held = hidKeysHeld();
        observed_buttons |= down;
        circlePosition circle = {0}, cstick = {0};
        angularRate gyro = {0};
        touchPosition touch = {0};
        hidCircleRead(&circle);
        hidTouchRead(&touch);
        if (supported) hidCstickRead(&cstick);
        if (gyro_enabled) hidGyroRead(&gyro);
        record_ranges(circle, cstick, gyro);
        if (down) log_event("phase=input down=0x%08lx held=0x%08lx observed=0x%08lx touch=%u,%u",
            (unsigned long)down, (unsigned long)held, (unsigned long)observed_buttons, (unsigned)touch.px, (unsigned)touch.py);
        if ((down & KEY_A) && supported) {
            memory_snapshot("manual_snapshot");
            input_summary("manual_input_summary", observed_buttons);
        }
        if ((down & KEY_X) && supported) {
            speedup = !speedup;
            osSetSpeedupEnable(speedup);
            log_event("phase=speedup requested=%d actual_clock_unverified=1", speedup);
        }
        const u64 now = osGetTime();
        if (now - last_heartbeat >= 5000) {
            log_event("phase=heartbeat circle=%d,%d cstick=%d,%d gyro_raw_roll_pitch_yaw=%d,%d,%d",
                circle.dx, circle.dy, cstick.dx, cstick.dy, gyro.x, gyro.y, gyro.z);
            last_heartbeat = now;
        }
        if (now - last_display >= 100 || down) {
            consoleClear();
            printf("CZ3DS environment probe\n%s\n\n", CZ3DS_BUILD_ID);
            printf("New 3DS check: %s (0x%08lx)\n", supported ? "PASS" : "UNSUPPORTED / FAILED", (unsigned long)(uint32_t)model_result);
            printf("Log: %s (open errno %d)\n", log_file && !log_failed ? "writing" : "UNAVAILABLE / FAILED", log_open_error);
            printf("SD log folder: /3ds/cz3ds/\n");
            if (!supported) printf("\nNew Nintendo 3DS required.\n");
            else {
                printf("Speedup request: %s (clock unverified)\n", speedup ? "on" : "off");
                printf("Circle Pad: %6d %6d\n", circle.dx, circle.dy);
                printf("C-stick:    %6d %6d\n", cstick.dx, cstick.dy);
                printf("Keys held:  %08lx\n", (unsigned long)held);
                printf("Keys seen:  %08lx\n", (unsigned long)observed_buttons);
                printf("Touch:      %u %u\n", (unsigned)touch.px, (unsigned)touch.py);
                printf("Gyro enable result: %08lx\n", (unsigned long)(uint32_t)gyro_result);
                printf("Raw roll/pitch/yaw: %d %d %d\n", gyro.x, gyro.y, gyro.z);
                printf("Gyro coefficient: %s\n", coefficient_valid ? "available (logged)" : "unavailable");
                printf("Linear allocator free: %lu KiB\n", (unsigned long)(linearSpaceFree()/1024));
                printf("\nA: log snapshot  X: speedup request\n");
            }
            printf("START: exit\n\nNo game loaded. No FPS measurement.\n");
            last_display = now;
        }
        if (down & KEY_START) break;
        gfxFlushBuffers();
        gfxSwapBuffers();
        gspWaitForVBlank();
    }
    input_summary("final_input_summary", observed_buttons);
    if (gyro_enabled) {
        const Result result = HIDUSER_DisableGyroscope();
        log_event("phase=gyro_shutdown result=0x%08lx", (unsigned long)(uint32_t)result);
    }
    if (supported) osSetSpeedupEnable(false);
    memory_snapshot("exit_memory");
    log_event("phase=graphics_shutdown_begin");
    gfxExit();
    log_event("phase=clean_exit");
    if (log_file) fclose(log_file);
    return 0;
}
