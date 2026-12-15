#!/usr/bin/env python3
"""Authorize only the exact known OAuth bootstrap for a one-time Wrangler handoff."""
from __future__ import annotations
import argparse
from email.parser import BytesParser
from email.policy import default
import hashlib
import json
import os
from pathlib import Path
import urllib.request

ACCOUNT='04d4f1ffff3b71c806e31ec12859be6f'
WORKER='lecturer-materials'
TAG='166a93f383cc499cac8c12dfc29159c6'
ETAG='44e2f1f2544ae815c9cd74db48cc8a6bdc96aafe6aab01dd37a4cdaf4de19108'
SOURCE='918f2fb426188273cd21ae95b5b1995f02a4b140fc1b3b52ab959dc90198a467'
BUILD='80b4b17f62fd96ac5032416e6014101b479aa1caad7f8b5e630694538c9c959a'
BINDINGS=[
    {'name':'CONTACT_EMAIL','type':'plain_text','text':'hicallsh@gmail.com'},
    {'name':'RESEND_FROM_EMAIL','type':'plain_text','text':'Lecturer Website <onboarding@resend.dev>'},
    {'name':'MAIL_FROM_EMAIL','type':'plain_text','text':'noreply@hicall.web.id'},
    {'name':'WORKER_BUILD_ID','type':'plain_text','text':BUILD},
    {'name':'CONTACT_EMAIL_ROUTING','type':'send_email','destination_address':'hicallsh@gmail.com'},
]


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):
        return None


def validate(service,settings,secrets,content_type,content,subdomain):
    script=service.get('default_environment',{}).get('script',{})
    if script.get('tag')!=TAG or script.get('etag')!=ETAG or script.get('last_deployed_from')!='api':
        raise ValueError('Not the exact known API bootstrap; adoption denied')
    if settings.get('compatibility_date')!='2026-04-27' or settings.get('compatibility_flags',[]):
        raise ValueError('Runtime configuration changed; adoption denied')
    actual=sorted(settings.get('bindings',[]),key=lambda b:b.get('name',''))
    if actual!=sorted(BINDINGS,key=lambda b:b['name']) or secrets:
        raise ValueError('Bindings or secrets changed; adoption denied')
    for field in ('assets','limits','migrations','placement','tail_consumers'):
        if settings.get(field):
            raise ValueError('Unreviewed runtime settings; adoption denied')
    if settings.get('logpush') or (settings.get('observability') or {}).get('enabled'):
        raise ValueError('Unreviewed observability settings; adoption denied')
    if subdomain.get('enabled') is not True or subdomain.get('previews_enabled') is not False:
        raise ValueError('Public routing changed; adoption denied')
    if not content_type.lower().startswith('multipart/form-data'):
        raise ValueError('Unexpected code response; adoption denied')
    message=BytesParser(policy=default).parsebytes(
        b'MIME-Version: 1.0\r\nContent-Type: '+content_type.encode('ascii')+b'\r\n\r\n'+content)
    parts=list(message.iter_parts())
    if len(parts)!=1 or parts[0].get_param('name',header='content-disposition')!='index.js':
        raise ValueError('Unknown code modules; adoption denied')
    body=parts[0].get_payload(decode=True)
    if hashlib.sha256(body).hexdigest()!=SOURCE:
        raise ValueError('Remote code differs from audited bootstrap; adoption denied')
    return {'verified':True,'worker':WORKER,'workerTag':TAG,'sourceSHA256':SOURCE,
            'expectedBuild':BUILD,'bindingsMatch':True,'noUnexpectedSecrets':True,
            'scope':'One-time handoff only; subsequent deployments remain strict'}


def main(argv=None):
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--output',type=Path,required=True)
    args=p.parse_args(argv)
    token=os.environ.get('CLOUDFLARE_API_TOKEN','')
    if os.environ.get('CLOUDFLARE_ACCOUNT_ID')!=ACCOUNT or not token:
        raise ValueError('Missing credentials or wrong account; adoption denied')
    source=Path(__file__).resolve().parents[1]/'worker/contact-form/src/index.js'
    if hashlib.sha256(source.read_bytes()).hexdigest()!=SOURCE or os.environ.get('WORKER_BUILD_ID')!=BUILD:
        raise ValueError('Local deployment differs from audited bootstrap; adoption denied')
    opener=urllib.request.build_opener(NoRedirect())
    def read(suffix,raw=False):
        req=urllib.request.Request(f'https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/workers/'+suffix,
            headers={'Authorization':'Bearer '+token,'User-Agent':'hermes-verified-bootstrap-adoption'})
        with opener.open(req,timeout=20) as r:
            b=r.read(262145)
            if r.status!=200 or len(b)>262144:
                raise ValueError('Remote observation incomplete; adoption denied')
            if raw:return r.headers.get('content-type',''),b
            d=json.loads(b)
            if d.get('success') is not True:
                raise ValueError('Remote observation failed; adoption denied')
            return d['result']
    service=read('services/'+WORKER)
    settings=read('scripts/'+WORKER+'/settings')
    secrets=read('scripts/'+WORKER+'/secrets')
    kind,body=read('scripts/'+WORKER,raw=True)
    subdomain=read('scripts/'+WORKER+'/subdomain')
    result=validate(service,settings,secrets,kind,body,subdomain)
    # Recheck provenance after all reads; a changed Worker is never silently adopted.
    if read('services/'+WORKER).get('default_environment',{}).get('script',{}).get('etag')!=ETAG:
        raise ValueError('Worker changed during verification; adoption denied')
    args.output.parent.mkdir(parents=True,exist_ok=True)
    args.output.write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps(result))
    return 0


if __name__=='__main__':
    raise SystemExit(main())
