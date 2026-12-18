import json,os,subprocess,sys
R='/home/user/nous/public/assets/u/'; OUT=R+'ktx/'; os.makedirs(OUT,exist_ok=True)
use={}
for s in ['S1','S2','S3','S4']:
    j=json.load(open(R+s+'.json'))
    for m in j['materials']:
        for k,v in (m.get('t') or {}).items():
            if k=='Sky' or v.endswith('.hdr'): continue
            use.setdefault(v,set()).add(k in('BaseMap','EmissionMap'))
print(len(use),'textures', sum(len(v) for v in use.values()),'outputs',flush=True)
env=dict(os.environ); B='/tmp/claude-0/s/060124706479/scratchpad/ktx/KTX-Software-4.4.0-Linux-x86_64/'
env['LD_LIBRARY_PATH']=B+'lib'
for f,modes in sorted(use.items()):
    for srgb in modes:
        o=OUT+os.path.splitext(f)[0]+('.s' if srgb else '')+'.ktx2'
        if os.path.exists(o): continue
        r=subprocess.run([B+'bin/toktx','--t2','--encode','uastc','--uastc_quality','2','--zcmp','18','--genmipmap','--filter','box','--lower_left_maps_to_s0t0','--assign_oetf','srgb' if srgb else 'linear',o+'.tmp',R+'tex/'+f],env=env,capture_output=True,text=True)
        if r.returncode: print('FAIL',f,r.stderr[:300],flush=True); continue
        os.rename(o+'.tmp' if os.path.exists(o+'.tmp') else o+'.tmp.ktx2',o); print('ok',o,flush=True)
print('DONE',flush=True)
