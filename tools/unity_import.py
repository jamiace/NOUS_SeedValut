# Reads the delivered Unity project (text scenes, native meshes, materials) and writes what the web client needs,
# without re-encoding anything: vertex/index buffers are copied as float32/uint32, textures, lightmaps and probes are copied byte for byte.
# usage: python3 tools/unity_import.py <NOUS unity project dir> <out dir>
import sys, os, re, json, shutil, glob, yaml, numpy as np

SRC, OUT = sys.argv[1], sys.argv[2]
A = os.path.join(SRC, 'Assets')
os.makedirs(OUT, exist_ok=True)
for d in ('tex', 'lm', 'refl'): os.makedirs(os.path.join(OUT, d), exist_ok=True)

guid = {}
for m in glob.glob(os.path.join(A, '**', '*.meta'), recursive=True):
    g = re.search(r'^guid: (\w+)', open(m, encoding='utf-8').read(), re.M)
    if g: guid[g.group(1)] = m[:-5]
SCRIPTS = {os.path.basename(p)[:-3]: g for g, p in guid.items() if p.endswith('.cs')}

def docs(path):
    s = open(path, encoding='utf-8').read()
    parts = re.split(r'^--- !u!(\d+) &(\d+).*$', s, flags=re.M)
    for i in range(1, len(parts), 3):
        body = yaml.load(parts[i + 2], Loader=yaml.CSafeLoader)
        kind, val = next(iter(body.items()))
        yield int(parts[i]), int(parts[i + 1]), kind, val

def v3(d): return np.array([d['x'], d['y'], d['z']], np.float64)
def quat(q):
    x, y, z, w = q['x'], q['y'], q['z'], q['w']
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
FLIP = np.array([-1.0, 1.0, 1.0])  # Unity (left-handed) -> three.js: mirror X
def P(v): return [round(float(x), 5) for x in (np.asarray(v) * FLIP)]
def col(c): return [round(c['r'], 6), round(c['g'], 6), round(c['b'], 6)]

tex_used = {}
def tex(ref):
    p = guid.get((ref or {}).get('guid', ''))
    if not p: return None
    n = os.path.basename(p)
    if n not in tex_used:
        tex_used[n] = p; shutil.copyfile(p, os.path.join(OUT, 'tex', n))
    return n

def material(path):
    _, _, _, m = next(docs(path)); sp = m['m_SavedProperties']
    fl = {k: v for e in sp['m_Floats'] for k, v in e.items()}; co = {k: v for e in sp['m_Colors'] for k, v in e.items()}
    te = {k: v for e in sp['m_TexEnvs'] for k, v in e.items()}
    shader = os.path.basename(guid.get(m['m_Shader'].get('guid', ''), '?'))
    o = {'name': m['m_Name'], 'shader': shader, 'f': {k[1:]: v for k, v in fl.items()}, 'c': {k[1:]: [v['r'], v['g'], v['b']] for k, v in co.items()}, 't': {}}
    for k, v in te.items():
        if k == '_Irradiance': continue
        n = tex(v['m_Texture'])
        if n: o['t'][k[1:]] = n; o.setdefault('st', {})[k[1:]] = [v['m_Scale']['x'], v['m_Scale']['y'], v['m_Offset']['x'], v['m_Offset']['y']]
    return o

def mesh(path):
    s = open(path, encoding='utf-8').read()
    vc = int(re.search(r'm_VertexCount: (\d+)', s).group(1))
    ch = [(int(a), int(b), int(c), int(d)) for a, b, c, d in re.findall(r'- stream: (\d+)\s+offset: (\d+)\s+format: (\d+)\s+dimension: (\d+)', s)]
    assert all(c[0] == 0 and c[2] == 0 for c in ch if c[3]), 'only float32 single-stream meshes expected'
    raw = bytes.fromhex(re.search(r'_typelessdata: ([0-9a-f]*)', s).group(1)); stride = len(raw) // vc
    v = np.frombuffer(raw, np.float32).reshape(vc, stride // 4)
    get = lambda i: v[:, ch[i][1] // 4: ch[i][1] // 4 + ch[i][3]] if ch[i][3] else None
    fmt = int(re.search(r'm_IndexFormat: (\d)', s).group(1))
    idx = np.frombuffer(bytes.fromhex(re.search(r'm_IndexBuffer: ([0-9a-f]*)', s).group(1)), np.uint32 if fmt else np.uint16).astype(np.uint32)
    subs = [(int(a) // (4 if fmt else 2), int(b)) for a, b in re.findall(r'firstByte: (\d+)\s+indexCount: (\d+)', s)]
    topo = set(re.findall(r'topology: (\d)', s)); assert topo == {'0'}, topo
    return {'p': get(0), 'n': get(1), 't': get(2), 'uv': get(4), 'uv2': get(5), 'idx': idx, 'subs': subs}

for st in sys.argv[3:] or ['S1', 'S2', 'S3', 'S4']:
    objs = {}; comp = {}
    for cls, fid, kind, val in docs(os.path.join(A, 'Scenes', st + '.unity')): comp[fid] = (kind, val)
    go = {f: v for f, (k, v) in comp.items() if k == 'GameObject'}
    tr = {v['m_GameObject']['fileID']: (f, v) for f, (k, v) in comp.items() if k == 'Transform'}
    trf = {f: v for f, (k, v) in comp.items() if k == 'Transform'}
    def of(g, kind): return [comp[c['component']['fileID']][1] for c in go[g]['m_Component'] if comp[c['component']['fileID']][0] == kind]
    def script(g, name): return [b for b in of(g, 'MonoBehaviour') if b['m_Script'].get('guid') == SCRIPTS.get(name)]
    world = {}
    def W(g):  # (R*S 3x3, translation), Unity space
        if g in world: return world[g]
        f, t = tr[g]; M = quat(t['m_LocalRotation']) @ np.diag(v3(t['m_LocalScale'])); T = v3(t['m_LocalPosition'])
        par = t['m_Father']['fileID']
        if par: PM, PT = W(trf[par]['m_GameObject']['fileID']); M, T = PM @ M, PM @ T + PT
        world[g] = (M, T); return world[g]
    def path(g):
        f, t = tr[g]; par = t['m_Father']['fileID']; n = go[g]['m_Name']
        return (path(trf[par]['m_GameObject']['fileID']) + '/' if par else '') + n
    def active(g):
        f, t = tr[g]; par = t['m_Father']['fileID']
        return bool(go[g]['m_IsActive']) and (active(trf[par]['m_GameObject']['fileID']) if par else True)
    rid = {}  # renderer fileID -> node index
    out = {'nodes': [], 'materials': [], 'lights': [], 'probes': [], 'cameras': [], 'colliders': [], 'marks': [], 'service': [], 'grid': None}
    mats = {}; blob = bytearray()
    def put(a):
        a = np.ascontiguousarray(a); off = len(blob); blob.extend(a.tobytes()); return [off, a.size]
    def mat_id(ref):
        g = ref.get('guid')
        if g not in mats: mats[g] = len(out['materials']); out['materials'].append(material(guid[g]))
        return mats[g]
    for g in go:
        full = path(g); grp = full.split('/')[1] if '/' in full else ''
        M, T = W(g); name = go[g]['m_Name']
        mf, mr = of(g, 'MeshFilter'), of(g, 'MeshRenderer')
        if mf and mr:
            m = mesh(guid[mf[0]['m_Mesh']['guid']]); R = M; Nm = np.linalg.inv(R).T
            if material(guid[mr[0]['m_Materials'][0]['guid']])['shader'] != 'Vault.shader':  # effect meshes animate in object space: keep them untouched with their matrix
                out['nodes'].append({'name': name, 'path': full, 'active': active(g), 'enabled': bool(mr[0]['m_Enabled']), 'local': True, 'M': R.tolist(), 'T': T.tolist(),
                                     'p': put(m['p']), 'uv': put(m['uv']), 'uv2': put(m['uv2']), 'i': put(m['idx']), 'groups': [[a_, c_, mat_id(mr[0]['m_Materials'][k])] for k, (a_, c_) in enumerate(m['subs'])],
                                     'bmin': [float(x) for x in ((m['p'] @ R.T + T) * FLIP).min(0)], 'bmax': [float(x) for x in ((m['p'] @ R.T + T) * FLIP).max(0)]})
                continue
            p = (m['p'].astype(np.float64) @ R.T + T) * FLIP
            n = m['n'].astype(np.float64) @ Nm.T; n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12); n *= FLIP
            node = {'name': name, 'path': full, 'active': active(g), 'enabled': bool(mr[0]['m_Enabled']), 'p': put(p.astype(np.float32)), 'n': put(n.astype(np.float32)),
                    'bmin': [float(x) for x in p.min(0)], 'bmax': [float(x) for x in p.max(0)]}
            if m['t'] is not None:
                t = m['t'].astype(np.float64); tt = t[:, :3] @ R.T; tt /= np.maximum(np.linalg.norm(tt, axis=1, keepdims=True), 1e-12)
                det = np.sign(np.linalg.det(R)) or 1.0
                node['t'] = put(np.concatenate([tt * FLIP, -t[:, 3:4] * det], 1).astype(np.float32))  # mirrored space flips handedness
            if m['uv'] is not None: node['uv'] = put(m['uv'])
            if m['uv2'] is not None: node['uv2'] = put(m['uv2'])
            idx = m['idx'].reshape(-1, 3)[:, ::-1] if np.linalg.det(R) > 0 else m['idx'].reshape(-1, 3)  # mirror reverses winding
            node['i'] = put(idx.astype(np.uint32)); node['groups'] = [[a, c, mat_id(mr[0]['m_Materials'][k])] for k, (a, c) in enumerate(m['subs'])]
            rid[[c['component']['fileID'] for c in go[g]['m_Component'] if comp[c['component']['fileID']][0] == 'MeshRenderer'][0]] = len(out['nodes'])
            out['nodes'].append(node)
        for l in of(g, 'Light'):
            fwd = M @ np.array([0, 0, 1.0]); fwd /= np.linalg.norm(fwd)
            o = {'name': name, 'path': full, 'group': grp, 'active': active(g), 'enabled': bool(l['m_Enabled']), 'type': ['spot', 'dir', 'point', 'area'][l['m_Type']],
                 'color': col(l['m_Color']), 'intensity': l['m_Intensity'], 'range': l['m_Range'], 'spot': l['m_SpotAngle'], 'inner': l['m_InnerSpotAngle'],
                 'shadows': l['m_Shadows']['m_Type'], 'p': P(T), 'dir': P(fwd), 'area': [l['m_AreaSize']['x'], l['m_AreaSize']['y']], 'go': g}
            out['lights'].append(o)
            for s in script(g, 'ServiceLight'):
                out['service'].append({'light': len(out['lights']) - 1, 'lens': s['lens']['fileID'], 'lit': col(s['litColor']), 'powered': bool(s['powered']), 'rated': s['ratedPower'], 'ripple': s['voltageRipple']})
        for r in of(g, 'ReflectionProbe'):
            out['probes'].append({'name': name, 'p': P(T), 'size': [r['m_BoxSize'][k] for k in 'xyz'], 'offset': P(v3(r['m_BoxOffset'])), 'intensity': r['m_IntensityMultiplier'], 'blend': r['m_BlendDistance'],
                                  'box': bool(r['m_BoxProjection']), 'importance': r['m_Importance'], 'tex': os.path.basename(guid[r['m_CustomBakedTexture']['guid']])})
        for c in of(g, 'Camera'):
            fwd = M @ np.array([0, 0, 1.0]); up = M @ np.array([0, 1.0, 0])
            out['cameras'].append({'name': name, 'enabled': bool(c['m_Enabled']) and active(g), 'p': P(T), 'dir': P(fwd), 'up': P(up), 'fov': c['field of view'], 'near': c['near clip plane'], 'far': c['far clip plane'], 'bg': col(c['m_BackGroundColor']), 'clear': c['m_ClearFlags']})
        for b in of(g, 'BoxCollider'):
            sz = v3(b['m_Size']) * np.linalg.norm(M, axis=0); ctr = M @ v3(b['m_Center']) + T; fx = M[:, 0] / np.linalg.norm(M[:, 0])
            out['colliders'].append({'n': name, 'p': P(ctr), 'd': [round(float(x), 4) for x in sz], 'yaw': round(float(np.degrees(np.arctan2(fx[2], fx[0]))), 3), 'trigger': bool(b['m_IsTrigger']), 'active': active(g)})
        if grp.startswith('07') and not (mf or of(g, 'Light') or of(g, 'Camera')) and full.count('/') >= 2:
            out['marks'].append({'name': name, 'p': P(T), 'path': full})
        for gs in script(g, 'GridSupply'):
            lf = {f: i for i, l in enumerate(out['lights'])  for f in [None]}
            out['grid'] = {'raw': gs}
    # resolve references that needed every object first
    lightByComp = {}
    for i, l in enumerate(out['lights']):
        for c in go[l['go']]['m_Component']:
            if comp[c['component']['fileID']][0] == 'Light': lightByComp[c['component']['fileID']] = i
    for s in out['service']: s['lens'] = rid.get(s['lens'], -1)
    if out['grid']:
        gs = out['grid']['raw']
        out['grid'] = {'flicker': bool(gs['flicker']), 'depth': gs['depth'],
                       'voltage': [[k['time'], k['value'], k['inSlope'], k['outSlope']] for k in gs['voltage']['m_Curve']],
                       'lights': [{'light': lightByComp.get(f['lamp']['fileID'], -1), 'circuit': f['circuit'], 'nominal': f['nominal']} for f in gs['lights']],
                       'surfaces': [{'node': rid.get(s['target']['fileID'], -1), 'slot': s['slot'], 'circuit': s['circuit'], 'tint': col(s['tint']), 'standby': s['standby'], 'nominal': s['nominal'], 'fuse': bool(s['fuse'])} for s in gs['surfaces']]}
    for l in out['lights']: del l['go']
    rs = next(v for k, v in comp.values() if k == 'RenderSettings')
    out['render'] = {'fog': bool(rs['m_Fog']), 'fogColor': col(rs['m_FogColor']), 'fogMode': rs['m_FogMode'], 'fogDensity': rs['m_FogDensity'], 'fogStart': rs['m_LinearFogStart'], 'fogEnd': rs['m_LinearFogEnd'],
                     'ambient': [col(rs['m_AmbientSkyColor']), col(rs['m_AmbientEquatorColor']), col(rs['m_AmbientGroundColor'])], 'ambientMode': rs['m_AmbientMode'], 'ambientIntensity': rs['m_AmbientIntensity'],
                     'reflectionIntensity': rs['m_ReflectionIntensity'], 'skybox': None}
    sk = guid.get(rs['m_SkyboxMaterial'].get('guid', ''))
    if sk: out['render']['skybox'] = material(sk)
    # post-processing volume
    for f, (k, v) in comp.items():
        if k == 'MonoBehaviour' and 'sharedProfile' in v:
            prof = {}
            for cls, fid, kind, val in docs(guid[v['sharedProfile']['guid']]):
                if val.get('m_Name') and val['m_Name'] != 'VolumeProfile':
                    prof[val['m_Name']] = {a: b['m_Value'] for a, b in val.items() if isinstance(b, dict) and 'm_Value' in b}
            out['grade'] = prof
    lm = os.path.join(A, 'Lightmaps', st + '_Diffuse.exr'); shutil.copyfile(lm, os.path.join(OUT, 'lm', st + '_Diffuse.exr'))
    for p in out['probes']: shutil.copyfile(os.path.join(A, 'Reflections', p['tex']), os.path.join(OUT, 'refl', p['tex']))
    out['lightmap'] = f'lm/{st}_Diffuse.exr'
    open(os.path.join(OUT, st + '.bin'), 'wb').write(blob)
    json.dump(out, open(os.path.join(OUT, st + '.json'), 'w'), ensure_ascii=False, separators=(',', ':'))
    tris = sum(n['i'][1] for n in out['nodes']) // 3
    print(st, 'nodes', len(out['nodes']), 'tris', tris, 'materials', len(out['materials']), 'lights', len(out['lights']), 'on', sum(l['enabled'] and l['active'] for l in out['lights']),
          'probes', len(out['probes']), 'colliders', len(out['colliders']), 'marks', len(out['marks']), 'service', len(out['service']), 'grid', bool(out['grid']), 'bin MB', round(len(blob) / 1e6, 1), flush=True)
print('textures copied', len(tex_used))
