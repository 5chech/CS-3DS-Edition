"""report.py [top=N] [inc=N] <pickles...>
Average time per function, by itself (top) and with everything it calls (inc). Compares builds; not real FPS."""
import sys,pickle,collections
A=[a for a in sys.argv[1:] if '=' in a]; F=[pickle.load(open(a,'rb')) for a in sys.argv[1:] if '=' not in a]
opt=lambda k,d:int(next((a.split('=')[1] for a in A if a.startswith(k)),d)); n=len(F); C=100; tots={}
for part in ('server','client'):
    tot=collections.Counter(); ins=collections.Counter(); mi=collections.Counter(); md=collections.Counter(); each=[]
    for (snap,end),*_ in F:
        fr=0
        for j,(dst,w) in enumerate(((ins,1),(mi,C),(md,C),(md,C*.5))):
            for f,v in end[j].items():
                b=snap[j].get(f,0) if snap else 0; v=b if part=='server' else v-b
                tot[f]+=v*w; dst[f]+=v; fr+=v*w
        each.append(round(fr/268e3,1))
    ms=lambda c:c/268e3/n
    print(f'== {part}: {ms(sum(tot.values())):.1f} ms {each} instructions {sum(ins.values())/n/1e3:.0f}k code misses {sum(mi.values())/n/1e3:.1f}k data misses {sum(md.values())/n/1e3:.1f}k')
    for f,v in tot.most_common(opt('top','14')): print(f'{ms(v):6.2f} ms  ins {ins[f]/n/1e3:7.1f}k  code {mi[f]/n:6.0f}  data {md[f]/n:6.0f}  {f}')
inc=sum((f[1] for f in F),collections.Counter()); cnt=sum((f[2] for f in F),collections.Counter()); big=sum((f[3] for f in F),collections.Counter()); calls=collections.Counter()
for (f,c),v in cnt.items(): calls[f]+=v
if opt('inc','70'):
    print('== with everything called')
    for f,v in inc.most_common(opt('inc','70')): print(f'{v/268e3/n:7.2f} ms  calls {calls[f]/n:7.0f}  {f[:70]}   <- '+', '.join(f'{c[:44]} {k/n:.0f}' for c,k in collections.Counter({c:k for (g,c),k in cnt.items() if g==f}).most_common(4)))
    print('bytes',[(a[0][:6],a[1][:40],int(v/n)) for a,v in big.most_common(12)])
