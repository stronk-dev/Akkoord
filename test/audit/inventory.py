#!/usr/bin/env python3
"""Regenerate the platform audit inventories from the code (stdlib only).

    python3 test/audit/inventory.py [--out DIR] [--notes DIR]

Writes api.tsv, surfaces.tsv, overlays.tsv, shared-components.tsv,
actions.tsv, journeys.tsv, personas.tsv, migrations.tsv and
dead-code-candidates.tsv into DIR (default: the private audit plan's
inventory folder, notes/queue/product/AUDIT-PLAN/inventory). Journeys from
the private register (scope.md, product/L01) are read from --notes when that
folder exists (default notes/queue) and skipped otherwise.

The tier columns of api.tsv come from evaluating the real gate lists of
internal/server (tiers.go, tierrules.go, admin.go, mediation.go, ownrec.go)
with Go's own ServeMux, so this needs a Go toolchain. The extraction is
textual (regular expressions over the source): it is an inventory for
review, not a contract. cli.tsv, flags.tsv, docs-repo.tsv, integrations.tsv and
scorecard.tsv of the plan are curated by hand and not rewritten here. The permission matrix (internal/server
audit_matrix_test.go) is the runtime check of the same routes.
"""
import argparse, glob, json, os, re, subprocess, sys, tempfile
from collections import Counter

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
ap = argparse.ArgumentParser()
ap.add_argument('--out', default=os.path.join(ROOT, 'notes/queue/product/AUDIT-PLAN/inventory'))
ap.add_argument('--notes', default=os.path.join(ROOT, 'notes/queue'))
ap.add_argument('-q', action='store_true', help='quiet')
args = ap.parse_args()
os.chdir(ROOT)
O = os.path.abspath(args.out) + '/'
NOTES = os.path.abspath(args.notes)
os.makedirs(O, exist_ok=True)
TMP = tempfile.mkdtemp(prefix='akkoord-inventory-')
def log(*a, **k):
    if not args.q:
        k.pop('file', None)
        print(*a, file=sys.stderr, **k)


def endpoints():
    LIT=re.compile(r'"((GET|POST|PUT|DELETE|PATCH|HEAD) (/[^"\s]*))"')
    regs=[];listed={}
    for f in sorted(glob.glob('internal/**/*.go',recursive=True)):
        if f.endswith('_test.go'): continue
        src=open(f).read().split('\n')
        inlist=None; mapkind=None
        for i,l in enumerate(src,1):
            m=re.match(r'\s*(?:var )?(\w+)\s*=\s*(?:gateMux\()?\[\]string\{',l)
            if m: inlist=m.group(1)
            if 'map[string]http.HandlerFunc{' in l:
                mapkind='mediator' if 'mediation' in f else 'admin'
            for lm in LIT.finditer(l):
                pat=lm.group(1); before=l[:lm.start()].rstrip(); rest=l[lm.end():]
                w=None
                if re.search(r'mux\.Handle(Func)?\($',before):
                    w='own-check'
                    if 's.auth(' in rest: w='session'
                    if 'adminOnly' in rest: w='admin'
                    if 'mediatorOnly' in rest: w='mediator'
                    if 'limit' in rest: w+='+ratelimit'
                    if 's.page(' in rest: w='page(app shell)'
                    if 'RedirectHandler' in rest or 'redirect(' in rest: w='redirect'
                elif re.search(r'\broute\($',before): w='session+media-capability'
                elif re.search(r'\bown\($',before): w='session+media-capability+own-account'
                elif mapkind and rest.startswith(':'): w=mapkind
                elif re.search(r'h\[$',before): w='admin'
                if w: regs.append(dict(pattern=pat,file=f,line=i,wrap=w))
                elif inlist: listed.setdefault(pat,[]).append(inlist)
            if inlist and re.match(r'^\s*\}\)?\s*$',l): inlist=None
            if mapkind and re.match(r'^\t+\}( \{)?\s*$',l): mapkind=None
    for m in ('GET','POST'):
        for p in ('/api/live/streams/{id}/chat','/api/releases/{id}/chat'):
            regs.append(dict(pattern=f'{m} {p}',file='internal/server/livechat.go',line=18,wrap='session'))
    for f in ['internal/server/server.go','internal/server/about.go']:
        src=open(f).read().split('\n')
        for i,l in enumerate(src,1):
            m=re.search(r'for _, p := range \[\]string\{(.*)\} \{',l)
            if m and 'HandleFunc("GET "+p' in src[i]:
                for p in re.findall(r'"([^"]+)"',m.group(1)):
                    regs.append(dict(pattern='GET '+p,file=f,line=i,wrap='page(app shell)'))
    regs.append(dict(pattern='GET /.well-known/akkoord (fed.WellKnownPath)',file='internal/server/server.go',line=237,wrap='own-check'))
    # The policy pages: one route per store.Policies key (datarights.go).
    pol = re.search(r'Policies\s*=\s*\[\]string\{([^}]*)\}', ''.join(open(f).read() for f in glob.glob('internal/store/*.go') if not f.endswith('_test.go')))
    for k in re.findall(r'"([^"]+)"', pol.group(1)) if pol else []:
        regs.append(dict(pattern='GET /'+k,file='internal/server/datarights.go',line=43,wrap='own-check'))
        regs.append(dict(pattern='GET /b/{slug}/'+k,file='internal/server/datarights.go',line=45,wrap='redirect'))
    regs = [r for r in regs if r['pattern'] not in ('GET /', 'GET /b/{slug}/')]
    seen={}
    for r in regs:
        if r['pattern'] in seen: r['dup']=1
        seen.setdefault(r['pattern'],r)
    log(len(regs),'registrations',len(seen),'unique',file=sys.stderr)
    miss=[p for p in listed if p not in seen]
    log('in gate lists but not registered:',len(miss),miss,file=sys.stderr)
    json.dump({'regs':list(seen.values()),'listed':listed},open(os.path.join(TMP,'eps.json'),'w'))
    from collections import Counter
    log(Counter(r['wrap'] for r in seen.values()),file=sys.stderr)
    log(Counter(r['pattern'].split()[0] for r in seen.values()),file=sys.stderr)



def gates():
    os.makedirs(os.path.join(TMP, 'gates'), exist_ok=True)
    S = 'internal/server/'
    def block(src,start):
        i=src.index('{',start);d=0
        for j in range(i,len(src)):
            d+= src[j]=='{'; d-= src[j]=='}'
            if d==0: return src[i:j+1]
    names={'personalRoutes':'tiers.go','personalCrewRoutes':'tiers.go','homeRoutes':'tiers.go','aanhangRoutes':'tiers.go','oudLidRoutes':'tiers.go','musicianRoutes':'tiers.go','bandlessRoutes':'tiers.go','bandlessGesprekRoutes':'tiers.go','adminRoutes':'admin.go','mediatorRoutes':'mediation.go','ownRecRoutesList':'ownrec.go'}
    out=['package main','import ("fmt";"net/http";"strings";"os";"bufio")']
    for n,f in names.items():
        src=open(S+f).read(); k=src.index('var '+n+' = []string')
        out.append(f'var {n} = []string'+block(src,k))
    tr=open(S+'tierrules.go').read()
    lid=[]
    for ent in re.split(r'\{Key: ',tr.split('var tierRules')[1].split('var lidOnly')[0])[1:]:
        if 'Invaller: true' in ent.split('Routes')[0]: continue
        lid+=re.findall(r'"((?:GET|POST|PUT|DELETE|PATCH) [^"]+)"',ent)
    out.append('var lidOnly = []string{'+','.join(json.dumps(x) for x in lid)+'}')
    t=open(S+'tiers.go').read(); k=t.index('var restGate = gateMux(')
    rg=t[k:].split('\n')[0:3]
    rest=re.findall(r'"((?:GET|POST|PUT|DELETE|PATCH) [^"]+)"',t[k:t.index(')',k+30)+1]) 
    out.append('var restList = []string{'+','.join(json.dumps(x) for x in rest)+'}')
    out.append('''
    func gm(ps ...[]string) *http.ServeMux { m:=http.NewServeMux(); for _,l:=range ps { for _,p:=range l { m.Handle(p, http.NotFoundHandler()) } }; return m }
    func has(m *http.ServeMux, r *http.Request) bool { _,p:=m.Handler(r); return p!="" }
    func main(){
     musician:=gm(musicianRoutes); wacht:=gm(personalRoutes,ownRecRoutesList,personalCrewRoutes,adminRoutes,mediatorRoutes)
     aanhang:=gm(personalRoutes,ownRecRoutesList,personalCrewRoutes,adminRoutes,mediatorRoutes,aanhangRoutes)
     lidg:=gm(lidOnly); oud:=gm(personalRoutes,ownRecRoutesList,personalCrewRoutes,adminRoutes,mediatorRoutes,oudLidRoutes)
     home:=gm(homeRoutes); bandless:=gm(bandlessRoutes,ownRecRoutesList,personalCrewRoutes); gesprek:=gm(bandlessGesprekRoutes); rest:=gm(restList)
     sc:=bufio.NewScanner(os.Stdin)
     for sc.Scan(){ line:=sc.Text(); f:=strings.SplitN(line," ",2); p:=f[1]
      p=strings.NewReplacer("{$}","","...}","}").Replace(p)
      for strings.Contains(p,"{"){ a:=strings.Index(p,"{"); b:=strings.Index(p,"}"); p=p[:a]+"7"+p[b+1:] }
      r,_:=http.NewRequest(f[0],"http://x"+p,nil)
      b:=func(x bool)string{if x{return "y"};return "-"}
      lidOK:=true; inv:= !has(lidg,r)
      fmt.Println(line+"\\t"+b(lidOK)+"\\t"+b(inv)+"\\t"+b(!has(lidg,r)&&has(aanhang,r))+"\\t"+b(!has(lidg,r)&&has(wacht,r))+"\\t"+b(!has(lidg,r)&&has(oud,r))+"\\t"+b(has(home,r))+"\\t"+b(has(bandless,r)||has(gesprek,r))+"\\t"+b(has(musician,r))+"\\t"+b(has(lidg,r))+"\\t"+b(has(rest,r)))
     }
    }''')
    open(os.path.join(TMP,'gates','main.go'),'w').write('\n'.join(out))

    open(os.path.join(TMP, 'gates', 'go.mod'), 'w').write('module gates\n\ngo 1.22\n')
    subprocess.run(['go', 'build', '-o', 'g', '.'], cwd=os.path.join(TMP, 'gates'), check=True)
    return [os.path.join(TMP, 'gates', 'g')]


def api(GATES):
    d=json.load(open(os.path.join(TMP,'eps.json')))
    regs=d['regs']
    # function bodies index
    bodies={}
    for f in glob.glob('internal/server/*.go'):
        if f.endswith('_test.go'): continue
        src=open(f).read()
        for m in re.finditer(r'^func \(s \*server\) (\w+)\(',src,re.M):
            end=src.find('\n}\n',m.end())
            bodies[m.group(1)]=src[m.end():end]
    CHK=[('tierMay','tierMay'),('MayManage','MayManage'),('canOrganize','organiser'),('crew','crew'),('Musician(','musician-card'),('isAdmin','admin'),('sessionAdmin','admin'),('CanSee','visibility'),('visibleSQL','visibility'),('mayView','visibility'),('audience','audience'),('uploader','uploader'),('Owner','owner'),('token','token'),('capab','capability'),('Plan','plan-limit'),('rights','rights')]
    pats=[r['pattern'] for r in regs if not r['pattern'].startswith('GET /.well')]
    p=subprocess.run(GATES,input='\n'.join(pats),capture_output=True,text=True).stdout
    gates={l.split('\t')[0]:l.split('\t')[1:] for l in p.strip().split('\n')}
    rows=[]
    for r in regs:
        m,_,path=r['pattern'].partition(' ')
        line=open(r['file']).read().split('\n')[r['line']-1]
        h=re.findall(r's\.(\w+)\)*\s*,?\s*(?://.*)?$',line.split(r['pattern'],1)[-1].split('//')[0].strip()+'') or re.findall(r's\.(\w+)',line.split(r['pattern'],1)[-1])
        h=[x for x in h if x not in ('auth','adminOnly','mediatorOnly','page','app','mediaOn','limit')]
        hn=h[-1] if h else ''
        if not hn:
            hs=re.findall(r's\.(\w+)',line.split(r['pattern'],1)[-1]); hs=[x for x in hs if x not in ('auth','adminOnly','mediatorOnly','page','app','mediaOn')]; hn=hs[0] if hs else ''
        body=bodies.get(hn,'')
        checks=sorted({lab for k,lab in CHK if k in body})
        api=path.startswith('/api/')
        mut= m in ('POST','PUT','DELETE','PATCH')
        g=gates.get(r['pattern'],['']*10)
        sess='session' in r['wrap']
        def t(i): return g[i] if sess else 'n/a'
        rows.append([m,path,r['wrap'],'yes' if api and mut else ('n/a' if not api else 'no'),'yes' if mut else 'no',
          t(0),t(1),t(2),t(3),t(4),t(5),t(6),t(7),t(8), hn, ';'.join(checks) or '-', f"{r['file']}:{r['line']}"])
    rows.sort(key=lambda x:(x[1],x[0]))
    hdr=['method','path','guard','csrf_header_required','mutating','lid','invaller','aanhang','wacht','oud_lid','home_route(any let-in account)','bandless_account','musician_card_gate','lid_only_rule','handler','handler_checks(grep)','registered_at']
    with open(os.path.join(O,'api.tsv'),'w') as f:
        f.write('\t'.join(hdr)+'\n')
        for r in rows: f.write('\t'.join(r)+'\n')
    from collections import Counter
    log(len(rows)); log(Counter(r[2] for r in rows)); log('mutating',sum(r[4]=='yes' for r in rows)); 
    for i,n in [(5,'lid'),(6,'inv'),(7,'aanh'),(8,'wacht'),(9,'oud'),(10,'home'),(11,'bandless'),(13,'lidonly')]:
        log(n,sum(r[i]=='y' for r in rows))
    log('no handler',sum(1 for r in rows if not r[14]))
    log('public api (no session)', sum(1 for r in rows if r[1].startswith('/api') and 'session' not in r[2] and r[2] not in('admin','mediator')))
    log('non-api', sum(1 for r in rows if not r[1].startswith('/api')))



def surfaces():
    A = 'web/src/app/'
    files={}
    for f in glob.glob('web/src/**/*.ts',recursive=True)+glob.glob('web/brand/*.js'):
        if f.endswith('.test.ts'): continue
        files[f]=open(f).read()
    def imps(f):
        out=[]
        for m in re.finditer(r'''(?:from|import)\s*\(?\s*['"](\.{1,2}/[^'"]+)['"]''',files[f]):
            p=os.path.normpath(os.path.join(os.path.dirname(f),m.group(1)))
            if p in files: out.append(p)
        return out
    G={f:imps(f) for f in files}
    def reach(e):
        seen=set();st=[e]
        while st:
            x=st.pop()
            if x in seen: continue
            seen.add(x); st+=G.get(x,[])
        return seen
    VIEWS=[
    ('vandaag','/vandaag (and / signed in)','today.ts','lid,invaller,aanhang,oud-lid,geen(no band)','start page'),
    ('liedjes','/liedjes[/{id}]','songs.ts','lid,invaller','song list, sheet, editor, Podium (rule 1: never aanhang)'),
    ('setlijsten','/setlijsten[/{id}]','setlists.ts','lid,invaller','also Agenda tab Sets'),
    ('planner','/planner[/{YYYY-MM}]','planner.ts','lid,invaller (aanhang -> agenda)','Agenda · Maand'),
    ('agenda','/agenda, /agenda/geweest','tiers.ts','lid,invaller,aanhang','Agenda · Komend / Geweest'),
    ('afspraak','/afspraak/{id} (+?deel=erna, #afronden, #needs)','afspraak.ts','lid,invaller (aanhang -> agenda?event)','one rehearsal or gig'),
    ('repetitie','/repetitie/{id} (redirects to afspraak)','repetitie.ts','lid,invaller','legacy redirect'),
    ('oefenen','/oefenen','practice.ts','lid,invaller','tabs lijst, wissels'),
    ('grepen','/grepen','grepen.ts','lid,invaller','tool of Oefenen'),
    ('opnames','/opnames[/{id}[/bewerken]], /opnames/sessie/{night}[/bewerken], /opnames/album/{night}, /opnames/liedje/{id}','recordings.ts','lid,invaller,aanhang(filtered)','recordings, sessions, albums'),
    ('band','/band','band.ts','lid,invaller','band profile (sub-tabs below)'),
    ('ik','/ik','ik.ts','every signed-in tier incl. wacht and geen','personal (sub-tabs below)'),
    ('overleg','/overleg/...','talkview.ts','lid,invaller,aanhang(filtered),oud-lid,geen(own Gesprekken)','conversations'),
    ('scene','/scene/...','sceneview.ts','lid,invaller,aanhang,oud-lid,geen(with home); musician card gates some','the Scene'),
    ('wacht','(any band path while waiting)','tiers.ts','wacht','waiting for approval'),
    ('afscheid','/afscheid','lineup.ts','oud-lid','former member folder'),
    ('beheer','/beheer?tab=&view=','beheer.ts','server admin','server admin (tabs below)'),
    ('bemiddeling','/bemiddeling','bemiddeling.ts','mediator role','mediated evening'),
    ('aanvragen','/aanvragen','aanvraag.ts','signed-out and signed-in','request a band'),
    ('aanhang-join','/aanhang/{slug}','fanjoin.ts','signed-out and signed-in','become aanhang from a public band page'),
    ('avond','/avond[/{code}]','avond.ts','signed-out organiser','organiser public page'),
    ('over','/over, /afspraken, /nieuw','about.ts','everyone incl. signed-out','about, house rules, news'),
    ('live','/live/{id}','broadcastviewer.ts','by stream audience (server checks)','live viewer in app'),
    ('gone','(unknown path)','gone.ts','everyone','UX §4an not-found'),
    ('landing','/ (signed out)','landing.ts','signed-out visitor','landing page'),
    ('login','(dialog over skeleton on band paths)','login.ts','signed-out visitor','sign-in, passkey, recovery'),
    ('skeleton','(band path signed out)','skeleton.ts','signed-out visitor','grey page shape under Inloggen'),
    ('invite','/i/{token}, /i/{band}/{token}, /d/{token}','links.ts','signed-out and signed-in','invite and device links'),
    ('share-scat','/s/{token}','scat.ts','signed-out (rule 1: scat only)','song share link'),
    ('space-invite','/ruimte/{token}','links.ts','signed-in','space invitation'),
    ('koppel','/koppel/{code}','settingsui.ts','signed-in','device pairing QR target'),
    ]
    SUBS=[]
    for s in 'statistiek podium podiumplan leden leerlijst afspraken kroniek bandpagina videos instellingen pot spullen'.split(): SUBS.append(('band/'+s,'/band/'+s,'band.ts','lid,invaller (lid-only actions inside)','band sub-tab'))
    for s in 'overzicht profiel instellingen account agenda privacy muzikantkaart uitnodigen wiebetaaldwat opnames'.split(): SUBS.append(('ik/'+s,'/ik/'+s if s!='overzicht' else '/ik','ik.ts','every signed-in tier','Ik sub-tab'))
    ov_paths={'home':'/overleg','inbox':'/overleg/inbox','conv':'/overleg/{id}','topics':'/overleg/onderwerpen','newspace':'/overleg/ruimte/nieuw','space':'/overleg/ruimte/{id}','new':'/overleg/nieuw[/{space}]'}
    for s,p in ov_paths.items(): SUBS.append(('overleg/'+s,p,'talkview.ts','see overleg','Overleg route kind'))
    sc={'voorjou':'/scene','luisteren':'/scene/luisteren','sceneEvent':'/scene/{id}','pleinen':'/scene/pleinen','topic':'/scene/onderwerp/{id}','plein':'/scene/plein/{id}','prikbord':'/scene/prikbord[/...]','muzikanten':'/scene/muzikanten','muzikant':'/scene/muzikanten/{id}','bands':'/scene/bands','band':'/scene/bands/{id}','release':'/scene/bands/{id}/r/{rid}, /scene/muzikanten/{id}/r/{rid}','post':'.../bericht/{pid}','spelen':'/scene/spelen (+wil-spelen/nieuw, support/nieuw)'}
    for k,v in sc.items(): SUBS.append(('scene/'+k,v,'sceneview.ts','see scene','Scene route kind'))
    src=open(A+'adminroute.ts').read()
    tabs=re.findall(r"\['([a-z]+)','([^']+)'\]",src.split('export const views')[0])
    for k,l in tabs: SUBS.append(('beheer/'+k,f'/beheer?tab={k}','beheer.ts','server admin','Beheer tab '+l))
    for tab,body in re.findall(r"(\w+): \[(\[.*?\])\],",src.split('export const views')[1].split('};')[0]):
        for k,l in re.findall(r"\['([a-z]+)','([^']+)'\]",body): SUBS.append((f'beheer/{tab}/{k}',f'/beheer?tab={tab}&view={k}','beheer.ts','server admin','Beheer view '+l))
    for k,l in [('komend','/agenda'),('maand','/planner'),('geweest','/agenda/geweest'),('sets','/setlijsten')]: SUBS.append(('agenda/'+k,l,'tiers.ts','lid,invaller (aanhang: komend, geweest)','Agenda tab'))
    for k in ['lijst','wissels']: SUBS.append(('oefenen/'+k,'/oefenen (tab)','practice.ts','lid,invaller','Oefenen tab'))
    for k,n in [('song-sheet','sheet view (paper/screen)'),('song-editor','editor pane (text, grips tabs)'),('song-podium','Podium / stage mode'),('song-meespelen','Meespelen / play-along dock')]: SUBS.append(('liedjes/'+k,'/liedjes/{id}','songs.ts','lid,invaller',n))
    pub=[]
    for l in open(O+'api.tsv').read().split('\n')[1:]:
        c=l.split('\t')
        if len(c)<3: continue
        if c[0]=='GET' and not c[1].startswith('/api') and c[2] in('own-check','own-check+ratelimit') and not re.search(r'/(assets|brand)/|favicon|manifest|sw.js|healthz|well-known|/audio|/cover|/logo|/photo|/download|\.ics|\.rss|/opname/|/m/\{ws\}',c[1]):
            pub.append(('server:'+c[1],c[1],c[16],'signed-out (public) unless noted','server-rendered or token page'))
    rows=[]
    for v in VIEWS: rows.append(['view',*v])
    for v in SUBS: rows.append(['subview',*v])
    for v in pub: rows.append(['server-page',*v])
    OV=re.compile(r'\b(overlay|formDialog|modal|choose|askDialog|menu|sheet|choosePair|confirmResolution|askPublic|chooseReleaseTake|chooseVideo|askWholeSongs|askDownload|chooseInput|choosePattern)\(')
    ovs=[]
    for f in sorted(glob.glob(A+'*.ts')):
        if f.endswith('.test.ts'): continue
        lines=files[f].split('\n'); fn=''
        for i,l in enumerate(lines,1):
            m=re.match(r'\s*(?:export )?(?:async )?function (\w+)',l)
            if m: fn=m.group(1)
            if re.match(r'\s*(export )?(async )?function',l) or l.strip().startswith('//') or l.strip().startswith('*'): continue
            for mm in OV.finditer(l):
                k=mm.group(1); pre=l[:mm.start()]
                if pre.endswith('.') : continue
                ctx=' '.join(lines[i-1:i+3])
                key=re.findall(r"\b(?:t|tr|uiText|msg|planText|uiAttribute)\('([^']+)'",ctx)
                kind=re.findall(r"kind\s*:\s*'(\w+)'",ctx)
                ovs.append([f.split('/')[-1],str(i),k,kind[0] if kind else ('menu' if k=='menu' else ''),fn,key[0] if key else ''])
    with open(O+'overlays.tsv','w') as fh:
        fh.write('file\tline\thelper\tkind\tenclosing_function\tfirst_i18n_key_nearby\n')
        for o in ovs: fh.write('\t'.join(o)+'\n')
    for o in ovs: rows.append(['overlay',f"ov:{o[0]}:{o[1]}",f"{o[2]} in {o[4]}()",o[0],'role of host surface',o[5]])
    entries={v[0]:'web/src/app/'+v[2] for v in VIEWS}
    R={k:reach(e) for k,e in entries.items() if e in files}
    cnt={}
    for k,s in R.items():
        for f in s: cnt.setdefault(f,set()).add(k)
    shared=[[f.replace('web/src/',''),str(len(vs)),','.join(sorted(vs))] for f,vs in sorted(cnt.items(),key=lambda x:-len(x[1])) if len(vs)>1 and f not in entries.values()]
    with open(O+'shared-components.tsv','w') as fh:
        fh.write('module\tviews_reaching_it\tviews\n')
        for s in shared: fh.write('\t'.join(s)+'\n')
    with open(O+'surfaces.tsv','w') as fh:
        fh.write('kind\tid\tpath_or_trigger\tentry_or_file\troles_that_reach_it\tnote\n')
        for r in rows: fh.write('\t'.join(r)+'\n')
    from collections import Counter
    log(Counter(r[0] for r in rows)); log('overlay helpers',Counter(o[2] for o in ovs)); log('shared',len(shared),'of',len([f for f in files if f.startswith('web/src')]))
    un=[f for f in files if f.startswith('web/src/app') and f not in cnt]
    log('unreached',len(un),un[:40])
    json.dump({'unreached':un},open(os.path.join(TMP,'unreached.json'),'w'))
    # direct importers
    imp_by={}
    for f,ts in G.items():
        for t in ts: imp_by.setdefault(t,set()).add(f)
    rows2=[]
    for f,s in imp_by.items():
        if not f.startswith('web/src/app') or f in entries.values(): continue
        ui = bool(re.search(r'innerHTML|createElement|overlay\(|formDialog\(',files[f]))
        rows2.append([f.replace('web/src/',''),str(len(s)),str(len(cnt.get(f,()))),'ui' if ui else 'logic',','.join(sorted(x.split('/')[-1] for x in s))[:300]])
    rows2.sort(key=lambda r:-int(r[1]))
    with open(O+'shared-components.tsv','w') as fh:
        fh.write('module\tdirect_importers\tviews_reaching_transitively\tui_or_logic\timporters\n')
        for r in rows2: fh.write('\t'.join(r)+'\n')
    log('direct>=2 ui',sum(1 for r in rows2 if int(r[1])>=2 and r[3]=='ui'),'logic',sum(1 for r in rows2 if int(r[1])>=2 and r[3]=='logic'))



def actions():
    SURF={}
    pref=[('admin','beheer'),('beheer','beheer'),('catalogueadmin','beheer'),('spotifyadmin','beheer'),('song','liedjes'),('editor','liedjes'),('tabedit','liedjes'),('sheet','liedjes'),('stage','liedjes/podium'),('performance','liedjes/podium'),('rec','opnames'),('take','opnames'),('archive','opnames'),('release','opnames/releases'),('premiere','opnames/releases'),('broadcast','live'),('scene','scene'),('plein','scene'),('prikbord','scene'),('muzikant','scene'),('talk','overleg'),('conv','overleg'),('gesprek','overleg'),('overleg','overleg'),('thread','overleg'),('band','band'),('lineup','band/leden'),('pot','band/pot'),('wbw','ik/wiebetaaldwat'),('gear','band/spullen'),('plot','band/podiumplan'),('ik','ik'),('account','ik/account'),('profile','ik/profiel'),('settings','ik/instellingen'),('privacy','ik/privacy'),('planner','planner'),('agenda','agenda'),('afspraak','afspraak'),('session','afspraak'),('sessies','agenda/geweest'),('practice','oefenen'),('oefen','oefenen'),('grepen','grepen'),('setlist','setlijsten'),('landing','landing'),('login','login'),('today','vandaag'),('tiers','agenda'),('import','liedjes/import'),('aanvullen','liedjes'),('media','opnames/media'),('video','opnames/videos'),('live','live'),('mail','ik/instellingen'),('notify','shell/bell'),('search','shell/search'),('player','shell/player'),('nowplaying','shell/player'),('crew','crew'),('needs','afspraak/needs'),('invaller','band/invallers'),('avond','avond'),('bemiddel','bemiddeling'),('aanvraag','aanvragen'),('fanjoin','aanhang-join'),('about','over'),('luisteren','scene/luisteren'),('spotify','ik/instellingen+player'),('machines','beheer'),('context','shell/menus'),('core','shell'),('main','shell'),('bottom','shell/bottom bar')]
    def surf(f):
        b=f.split('/')[-1].replace('.ts','')
        for p,s in pref:
            if b.startswith(p): return s
        return 'shared:'+b
    TAG=re.compile(r'<(button|a|select|input|textarea|form|summary)\b([^>]*)>',re.S)
    KEY=re.compile(r"\b(?:t|tr|uiText|msg|planText|uiAttribute|uiAttr|text)\('([^']+)'")
    COND=re.compile(r"tier\(\)\s*[!=]==\s*'(\w[\w-]*)'|\bapp\.me\??\.(admin|mediator|home)\b|\bmay\('(\w+)'\)|\bisLid\b|\bcanEdit\b|\bcanManage\b|\bmine\b|\bown\b|\b(lid|aanhang|invaller)\b")
    rows=[]
    def scan(f,src,kindhint=''):
        lines=src.split('\n')
        offs=[0]
        for l in lines: offs.append(offs[-1]+len(l)+1)
        import bisect
        for m in TAG.finditer(src):
            tag,attrs=m.group(1),m.group(2)
            if tag=='input':
                ty=re.search(r'type="?(\w+)',attrs); ty=ty.group(1) if ty else 'text'
                if ty=='hidden': continue
                tag='input:'+ty
            if tag=='a' and 'href' not in attrs and 'data-' not in attrs: continue
            ln=bisect.bisect_right(offs,m.start())
            ident=';'.join(x for x in re.findall(r'\b(id|data-a|data-act|data-tab|data-nav|data-view|name|href|aria-label|data-i18n)="([^"]{1,80})"',attrs) and [f'{a}={v}' for a,v in re.findall(r'\b(id|data-a|data-act|data-tab|data-nav|data-view|name|href|data-i18n)="([^"]{1,80})"',attrs)])
            after=src[m.end():m.end()+200]
            k=KEY.findall(attrs+after)
            ctx='\n'.join(lines[max(0,ln-4):ln])
            cond=sorted({next((g for g in c if g),"?") for c in COND.findall(ctx)})
            rows.append([surf(f),f.replace('web/',''),str(ln),tag,ident[:200],k[0] if k else '',','.join(cond) or '-','static-template'])
        for i,l in enumerate(lines,1):
            for m in re.finditer(r"(\$\('(\w+)'\)|\b(\w+))\.onclick\s*=",l):
                rows.append([surf(f),f.replace('web/',''),str(i),'onclick-handler',('id='+m.group(2)) if m.group(2) else 'var='+(m.group(3) or ''),'','-','handler'])
            for m in re.finditer(r"addEventListener\('(click|submit|change|input|keydown|keyup|pointerdown|contextmenu)'",l):
                rows.append([surf(f),f.replace('web/',''),str(i),'listener:'+m.group(1),'','','-','handler'])
            for m in re.finditer(r"\{\s*(?:action:\s*'[^']*',\s*)?label:\s*([^,]+),[^}]*\brun:",l):
                k=KEY.findall(m.group(1))
                rows.append([surf(f),f.replace('web/',''),str(i),'menu-item','',k[0] if k else m.group(1)[:60],'-','menu'])
            for m in re.finditer(r"\b(?:e|ev|event)\.key\s*===\s*'([^']+)'",l):
                mods=','.join(x for x in ('ctrlKey','metaKey','shiftKey','altKey') if x in l)
                rows.append([surf(f),f.replace('web/',''),str(i),'key:'+m.group(1),mods,'','-','keyboard'])
            for m in re.finditer(r"kbd:\s*'([^']+)'",l):
                rows.append([surf(f),f.replace('web/',''),str(i),'kbd-hint:'+m.group(1),'','','-','keyboard'])
    for f in sorted(glob.glob('web/src/**/*.ts',recursive=True)):
        if f.endswith('.test.ts'): continue
        scan(f,open(f).read())
    scan('web/app.html',open('web/app.html').read())
    with open(O+'actions.tsv','w') as fh:
        fh.write('surface_guess\tfile\tline\telement\tidentity\tlabel_key\trole_condition_hint\tsource\n')
        for r in rows: fh.write('\t'.join(x.replace('\t',' ').replace('\n',' ') for x in r)+'\n')
    from collections import Counter
    log(len(rows)); log(Counter(r[3].split(':')[0] for r in rows)); log(Counter(r[7] for r in rows))
    c=Counter(r[0] for r in rows); log(c.most_common(45)); log('with role hint',sum(r[6]!='-' for r in rows))



def journeys():
    rows=[]
    src=open('test/e2e/reach-journeys.mjs').read()
    for m in re.finditer(r"J\('([a-z0-9-]+)',\s*'([a-z-]+)',\s*'(\w+)',\s*'(\w+)',\s*(['\"`])(.*?)\5,\s*\{(.{0,400})",src):
        o=m.group(7); home=re.search(r"home:\s*'([^']*)'",o); bud=re.search(r"momentBudget:\s*(\d+)",o); mom=re.search(r"moment:\s*'(\w+)'",o)
        rows.append(['reach',m.group(1),m.group(2),m.group(6),m.group(3)+'/'+m.group(4)+('/'+mom.group(1) if mom else ''),home.group(1) if home else '', 'budget '+(bud.group(1) if bud else 'freq'),'test/e2e/reach-journeys.mjs'])
    for tb in re.finditer(r"\.\.\.\[\s*\n((?:\s*\[['\"`][^\n]+\n)+)\s*\]\.map\(\(\[id,[^\n]*J\(id,\s*(\w+|'[^']*'),\s*'(\w+)',\s*'(\w+)',\s*`([^`]*)`",src):
        for r in re.findall(r"\[['\"`]([a-z0-9-]+)['\"`],\s*'(\w+)',\s*'([a-z-]+)'",tb.group(1)):
            rows.append(['reach',r[0],r[2],tb.group(5).replace('${lang}',r[1]),tb.group(3)+'/'+tb.group(4),'','budget freq','test/e2e/reach-journeys.mjs (table)'])
    nreach=len(rows)
    ux=open('docs/UX.md').read().split('## Surface review')[0]
    dom=''
    who=''
    for l in ux.split('\n'):
        m=re.match(r'^### (\d+)\. (.*)',l)
        if m: dom=m.group(1)+'. '+m.group(2); continue
        m=re.match(r'^\*\*Who\.\*\* (.*)',l)
        if m: who=m.group(1)[:120]
        mm=re.match(r'^- \*\*((\d+)\.\d+) (.+)\*\* · (.*)',l)
        if mm and dom: rows.append(['ux-workflow-step',mm.group(1)+' '+mm.group(3),who,'measured by '+mm.group(4)[:250],dom,'','',  'docs/UX.md'])
        m=re.match(r'^\| ((?:\d+\.|Stoppen)[^|]*) \| ([^|]*) \| ([^|]*) \| ([^|]*) \|',l)
        if m and dom: rows.append(['ux-workflow',dom.split('.')[0]+':'+m.group(1).strip(),who,m.group(3).strip()[:200],dom,m.group(4).strip()[:150],'','docs/UX.md'])
    p=open('docs/PERSONAS.md').read().split('## 4. Journeys per persona')[1]
    for blk in re.finditer(r'\*\*([^*]+)\.\*\*\s*\n((?:\d+\..*\n?)+)',p):
        steps=[s.strip() for s in re.findall(r'^\d+\.\s*(.*)$',blk.group(2),re.M)]
        rows.append(['personas-doc',blk.group(1),blk.group(1),' → '.join(s[:70] for s in steps)[:400],'trigger: '+steps[0][:80],'outcome/exit: '+steps[-1][:100],'','docs/PERSONAS.md §4'])
    sc=open(os.path.join(NOTES,'scope.md')).read().split('## Journey limits for the register')[-1]
    for l in sc.split('\n'):
        if l.startswith('| ') and not l.startswith(('| Journey','|---')):
            c=[x.strip() for x in l.strip('|').split('|')]
            if len(c)==6: rows.append(['register-journey',c[0],'(see finish line)',c[4][:300],'wave '+c[1]+' '+c[2],'outside: '+c[5][:120],f'{len(c[3].split())} items','notes/queue/scope.md'])
    L=open(os.path.join(NOTES,'product/L01/JOURNEYS.md')).read()
    for m in re.finditer(r'^#{2,4} (J?\d+[a-z]?[\.:·]? .*)$',L,re.M):
        rows.append(['L01-journey',m.group(1)[:80],'L01 P1–P11','','','','','notes/queue/product/L01/JOURNEYS.md'])
    with open(O+'journeys.tsv','w') as f:
        f.write('source\tid\tpersona\ttitle_or_steps\ttrigger_or_frequency\toutcome_or_home\tbudget\tfile\n')
        for r in rows: f.write('\t'.join(x.replace('\t',' ') for x in r)+'\n')
    from collections import Counter
    log(Counter(r[0] for r in rows)); log(Counter(r[2] for r in rows if r[0]=='reach').most_common(30))
    # personas
    pr=[]
    for m in re.finditer(r'^### ([RM]\d+) (.*)$',open('docs/PERSONAS.md').read(),re.M): pr.append(['docs/PERSONAS.md',m.group(1),m.group(2)])
    for m in re.finditer(r'^\| (P\d+) \| \*\*(.*?)\*\*[^|]*\| ([^|]*) \|',L,re.M): pr.append(['product/L01/JOURNEYS.md',m.group(1),m.group(2)+' ('+m.group(3).strip()+')'])
    for k,v in Counter(r[2] for r in rows if r[0]=='reach').items(): pr.append(['reach-journeys.mjs persona key',k,f'{v} measured journeys'])
    with open(O+'personas.tsv','w') as f:
        f.write('source\tid\tname\n'); [f.write('\t'.join(r)+'\n') for r in pr]
    log(len(pr))



def migrations():
    rows = []
    for f in sorted(glob.glob('internal/db/migrations/*.sql')):
        first = ''
        for l in open(f):
            l = l.strip()
            if l.startswith('--'):
                first = l.lstrip('- ').strip()
                break
        rows.append([os.path.basename(f), first.replace('\t', ' ')])
    with open(O + 'migrations.tsv', 'w') as fh:
        fh.write('file\tfirst_comment\n')
        for r in rows:
            fh.write('\t'.join(r) + '\n')
    log('migrations', len(rows))


def dead_code():
    files = {f: open(f).read() for f in glob.glob('web/src/**/*.ts', recursive=True)}
    ident = re.compile(r'[A-Za-z_$][\w$]*')
    words = {f: Counter(ident.findall(s)) for f, s in files.items()}
    prod = [f for f in files if not f.endswith('.test.ts')]
    tests = [f for f in files if f.endswith('.test.ts')]
    rows = []
    for f in sorted(prod):
        s = files[f]
        for m in re.finditer(r'^export (?:async )?(?:function\*?|const|let|class|type|interface|enum) (\w+)', s, re.M):
            name = m.group(1)
            if any(words[g][name] for g in prod if g != f):
                continue
            own = words[f][name] - 1
            in_test = sum(1 for g in tests if words[g][name])
            rows.append([f.replace('web/src/', ''), str(s[:m.start()].count('\n') + 1), name, str(own), str(in_test),
                         'unused' if own == 0 and in_test == 0 else ('tests-only' if own == 0 else 'own-file-only')])
    with open(O + 'dead-code-candidates.tsv', 'w') as fh:
        fh.write('file\tline\texport\tuses_in_own_file\ttest_files_using\tverdict\n')
        for r in rows:
            fh.write('\t'.join(r) + '\n')
    log('dead-code candidates', len(rows), Counter(r[5] for r in rows))

endpoints()
api(gates())
surfaces()
actions()
if os.path.isdir(NOTES) and os.path.exists(os.path.join(NOTES, 'scope.md')):
    journeys()
else:
    log('journeys: no private notes at', NOTES, '- skipped')
migrations()
dead_code()
log('inventories written to', O)
