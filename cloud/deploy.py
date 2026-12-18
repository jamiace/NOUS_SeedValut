# Deploys cloud/worker.mjs + game.mjs to Cloudflare Workers (name: nous-seedvault). Needs an API token for api.cloudflare.com
# with Workers Scripts Edit; here the token is supplied by the environment's proxy. usage: python3 cloud/deploy.py <account_id> [--first]
import json, sys, subprocess, os
R=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); A=sys.argv[1]; first='--first' in sys.argv; NAME='nous-seedvault'
mods={'worker.mjs':open(R+'/cloud/worker.mjs').read(),'game.mjs':open(R+'/game.mjs').read(),
      'stages.mjs':'export default '+open(R+'/public/data/stages.json').read()+';\n','crops.mjs':'export default '+open(R+'/public/data/crops.json').read()+';\n'}
meta={'main_module':'worker.mjs','compatibility_date':'2025-10-01',
      'bindings':[{'type':'r2_bucket','name':'BUCKET','bucket_name':'nous-seedvault'},{'type':'durable_object_namespace','name':'ROOMS','class_name':'NousRoom'}]}
if first: meta['migrations']={'new_tag':'v1','new_sqlite_classes':['NousRoom']}
T='/tmp/nous-deploy'; os.makedirs(T,exist_ok=True); args=['curl','-s','-X','PUT',f'https://api.cloudflare.com/client/v4/accounts/{A}/workers/scripts/{NAME}']
open(T+'/metadata.json','w').write(json.dumps(meta)); args+=['-F',f'metadata=@{T}/metadata.json;type=application/json']
for n,src in mods.items(): open(T+'/'+n,'w').write(src); args+=['-F',f'{n}=@{T}/{n};type=application/javascript+module']
d=json.loads(subprocess.run(args,capture_output=True,text=True).stdout); print('deploy',d.get('success'),d.get('errors'))
if d.get('success'):
    d=json.loads(subprocess.run(['curl','-s','-X','POST',f'https://api.cloudflare.com/client/v4/accounts/{A}/workers/scripts/{NAME}/subdomain','-H','Content-Type: application/json','-d','{"enabled":true,"previews_enabled":false}'],capture_output=True,text=True).stdout)
    print('workers.dev',d.get('success'),d.get('errors'),d.get('result'))
