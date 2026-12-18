import boto3, hashlib, os, sys, time, mimetypes
from concurrent.futures import ThreadPoolExecutor
from botocore.config import Config
A='<填入 Cloudflare 帳號 ID>'
tok='<填入新的 R2 API 權杖>'
s3=boto3.client('s3',endpoint_url=f'https://{A}.r2.cloudflarestorage.com',aws_access_key_id='<填入權杖 ID>',aws_secret_access_key=hashlib.sha256(tok.encode()).hexdigest(),region_name='auto',config=Config(signature_version='s3v4',retries={'max_attempts':8},max_pool_connections=16))
R='/home/user/nous/'; only=sys.argv[1:] ; jobs=[]
for root,src in (('site/','public/'),('site/vendor/three/build/','node_modules/three/build/'),('site/vendor/three/examples/jsm/','node_modules/three/examples/jsm/')):
    for d,_,fs in os.walk(R+src):
        if '/assets/env' in d: continue
        for f in fs:
            p=os.path.join(d,f); k=root+os.path.relpath(p,R+src)
            if only and not any(k.startswith(o) for o in only): continue
            jobs.append((p,k))
def up(j):
    p,k=j; s3.upload_file(p,'nous-seedvault',k); return os.path.getsize(p)
t=time.time()
with ThreadPoolExecutor(12) as ex: tot=sum(ex.map(up,jobs))
print(len(jobs),'files',round(tot/1e6),'MB',round(time.time()-t),'s')
