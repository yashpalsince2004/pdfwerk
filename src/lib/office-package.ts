// Build passive print markup. All text from office documents is escaped.
import { unzipSync, strFromU8 } from 'fflate';

export const escape = (s: string) => s.replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]!));
export const descendants = (e: Document | Element, name: string) => Array.from(e.getElementsByTagNameNS('*',name));
export const first = (e: Document | Element, name:string) => e.getElementsByTagNameNS('*',name)[0];
export const attr = (e: Element | undefined, local:string) => e && Array.from(e.attributes).find(a=>a.localName===local)?.value || '';
export const text = (e: Document | Element, name:string) => descendants(e,name).map(n=>n.textContent).join('');
const policy = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'";
export const frame = (body:string, css='',title='PDFWerk', defaults=true) => '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+policy+'"><title>'+escape(title)+'</title><style>'+(defaults?'body{font:11pt/1.45 Arial,sans-serif;color:#171717;overflow-wrap:anywhere}img{max-width:100%;height:auto}table{border-collapse:collapse}td,th{vertical-align:top;border:1px solid #aaa;padding:3px 6px}thead{display:table-header-group}p{margin:.3em 0}.sheet+.sheet,.slide+.slide{break-before:page}':'')+css+'</style></head><body>'+body+'</body></html>';

export function readPackage(bytes:Uint8Array, word=false) {
  let expanded=0, count=0;
  const parts=unzipSync(bytes,{filter(entry){
    if(++count>5000) throw Error('large');
    if(!/\.(xml|rels|jpg|jpeg|png|gif|webp)$/i.test(entry.name) &&
       !(word && /\.(svg|bmp|odttf|ttf|otf|woff2?)$/i.test(entry.name))) return false;
    expanded+=entry.originalSize;
    if(expanded>32*1024*1024 || entry.originalSize>12*1024*1024) throw Error('large');
    return true;
  }});
  function xml(path:string) {
    if(!Object.hasOwn(parts,path)) throw Error('format');
    const source=strFromU8(parts[path]);
    if(/<!DOCTYPE/i.test(source)) throw Error('format');
    const doc=new DOMParser().parseFromString(source,'application/xml');
    if(doc.getElementsByTagName('parsererror').length) throw Error('format');
    return doc;
  }
  function relationships(path:string) {
    const dir=path.slice(0,path.lastIndexOf('/')+1);
    const rel=dir+'_rels/'+path.slice(dir.length)+'.rels';
    const map=new Map<string,string>();
    if(parts[rel]) for(const item of descendants(xml(rel),'Relationship')){
      const target=attr(item,'Target');
      if(attr(item,'TargetMode')==='External'||!target) continue;
      const url=new URL(target,'https://package.invalid/'+path);
      if(url.origin==='https://package.invalid') map.set(attr(item,'Id'),decodeURIComponent(url.pathname.slice(1)));
    }
    return map;
  }
  const images=new Map<string,string>();
  let imageBytes=0;
  function image(path?:string) {
    if(!path || !Object.hasOwn(parts,path) || !/\.(jpe?g|png|gif|webp|bmp|svg)$/i.test(path)) return '';
    imageBytes+=parts[path].length;
    if(imageBytes>32*1024*1024) throw Error('large');
    if(!images.has(path)){
      images.set(path,'data:image/'+path.split('.').pop()!.toLowerCase().replace(/^jpg$/,'jpeg').replace(/^svg$/,'svg+xml')+';base64,'+base64(parts[path]));
    }
    return '<img alt="" src="'+images.get(path)+'">';
  }
  return {parts,xml,relationships,image};
}
export type Package=ReturnType<typeof readPackage>;

export function base64(data: Uint8Array) {
  let binary = '';
  for (let i = 0; i < data.length; i += 16384) {
    binary += String.fromCharCode(...data.subarray(i, i + 16384));
  }
  return btoa(binary);
}

export function children(parent: Element | undefined, name?: string) {
  return parent ? Array.from(parent.children).filter(el => !name || el.localName === name) : [];
}

export function child(parent: Element | undefined, name: string): Element | undefined {
  return parent && Array.from(parent.children).find(el => el.localName === name);
}

export function num(el: Element | undefined, key: string, fallback = 0) {
  const value = attr(el, key);
  return value && Number.isFinite(+value) ? +value : fallback;
}
