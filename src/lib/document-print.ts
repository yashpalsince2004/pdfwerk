import { attr, descendants, escape, first, frame, readPackage, text, type Package } from './office-package.ts';
import { wordPrint } from './word-print.ts';

function htmlPrint(input:string,title:string) {
  // Template contents are inert, including images, frames and custom elements.
  const template=document.createElement('template');
  template.innerHTML=input;
  const allowed=new Set('a abbr address article aside b blockquote br caption code col colgroup dd del details div dl dt em figcaption figure footer h1 h2 h3 h4 h5 h6 header hr i img li main mark ol p pre s section small span strong sub summary sup table tbody td tfoot th thead tr u ul style'.split(' '));
  for (const el of template.content.querySelectorAll('*')) {
    if(el.namespaceURI!=='http://www.w3.org/1999/xhtml'||!allowed.has(el.localName)){
      if(['script','template','iframe','object','svg','math','title','noscript'].includes(el.localName)) el.remove();
      else el.replaceWith(...el.childNodes);
      continue;
    }
    for(const a of Array.from(el.attributes)){
      if(['style','class','id','lang','dir','width','height','colspan','rowspan','alt'].includes(a.name)) continue;
      if(el.localName==='img' && a.name==='src' && /^data:image\/(png|jpeg|gif|webp);base64,/i.test(a.value)) continue;
      el.removeAttribute(a.name);
    }
  }
  if(!template.content.textContent?.trim() && !template.content.querySelector('img[src]')) throw Error('empty');
  return frame(template.innerHTML,'',title);
}

function slides(pkg:Package) {
  const path='ppt/presentation.xml', doc=pkg.xml(path), rel=pkg.relationships(path);
  const size=first(doc,'sldSz'), w=+attr(size,'cx')||9144000,h=+attr(size,'cy')||6858000;
  const ratio=w/h;
  const pages=descendants(doc,'sldId').map(slide=>{
    const rid=slide.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id') || Array.from(slide.attributes).find(a=>a.prefix && a.localName==='id')?.value;
    const path=rel.get(rid||'')||'', doc=pkg.xml(path), assets=pkg.relationships(path);
    const layoutPath=Array.from(assets.values()).find(p=>p.startsWith('ppt/slideLayouts/') && p.endsWith('.xml'));
    const slots=layoutPath?descendants(pkg.xml(layoutPath),'sp'):[];
    const shapes=Array.from(doc.getElementsByTagName('*')).filter(e=>['sp','pic','graphicFrame'].includes(e.localName));
    return '<section class="slide">'+shapes.map(shape=>{
      const placeholder=first(shape,'ph');
      const slot=placeholder && slots.find(s=>{
        const ph=first(s,'ph');
        return ph && (attr(placeholder,'idx')?attr(ph,'idx')===attr(placeholder,'idx'):attr(ph,'type')===attr(placeholder,'type'));
      });
      const transform=first(shape,'xfrm') || (slot && first(slot,'xfrm'));
      const off=transform && first(transform,'off'), ext=transform && first(transform,'ext');
      const positioning=off && ext?'position:absolute;left:'+(+attr(off,'x')/w*100)+'%;top:'+(+attr(off,'y')/h*100)+'%;width:'+(+attr(ext,'cx')/w*100)+'%;height:'+(+attr(ext,'cy')/h*100)+'%;':'';
      const image=pkg.image(assets.get(attr(first(shape,'blip'),'embed')));
      const paragraphs=descendants(shape,'p').map(p=>{
        const size=+attr(first(p,'rPr'),'sz');
        return '<p style="font-size:'+(size>0?size/100:18)+'pt">'+escape(text(p,'t'))+'</p>';
      }).join('');
      return '<div style="'+positioning+'">'+image+paragraphs+'</div>';
    }).join('')+'</section>';
  });
  if(!pages.length) throw Error('empty');
  return frame(pages.join(''),'@page{size:254mm '+(254/ratio)+'mm;margin:0}body{margin:0}.slide{width:100%;aspect-ratio:'+ratio+';position:relative;overflow:hidden}.slide img{width:100%;height:100%;object-fit:contain}.slide p{margin:0}','PowerPoint');
}
function numberFormatter(pkg:Package,book:Document) {
  const styles=pkg.parts['xl/styles.xml']?pkg.xml('xl/styles.xml'):null;
  const formats=styles && first(styles,'cellXfs');
  const custom=new Map(styles?descendants(styles,'numFmt').map(e=>[+attr(e,'numFmtId'),attr(e,'formatCode')]):[]);
  const epoch1904=['true','1'].includes(attr(first(book,'workbookPr'),'date1904'));
  return (raw:string,style:number)=>{
    if(!formats || !raw || !Number.isFinite(Number(raw))) return raw;
    const id=+attr(formats.children[style],'numFmtId');
    const code=custom.get(id)||'';
    const number=Number(raw);
    if(id===9 || id===10 || /%/.test(code)){
      const digits=id===10?2:(code.match(/\.(0+)%/)?.[1].length||0);
      return (number*100).toFixed(Math.min(digits,12))+'%';
    }
    const date=id>=14&&id<=22 || /[yd]/i.test(code.replace(/"[^"]*"|\\./g,''));
    if(date){
      const serial=epoch1904?number+1462:number;
      const value=new Date(Date.UTC(1899,11,serial<60?31:30)+Math.round(serial*86400000));
      if(!Number.isFinite(value.valueOf())) return raw;
      const iso=value.toISOString();
      if(id>=18&&id<=21) return iso.slice(11,19);
      return iso.slice(0,10)+(number%1?' '+iso.slice(11,19):'');
    }
    if(id===2||id===4) return number.toFixed(2);
    return raw;
  };
}
function workbook(pkg:Package) {
  const path='xl/workbook.xml',doc=pkg.xml(path),rel=pkg.relationships(path);
  const formatNumber=numberFormatter(pkg,doc);
  const strings=pkg.parts['xl/sharedStrings.xml']?descendants(pkg.xml('xl/sharedStrings.xml'),'si').map(e=>text(e,'t')):[];
  const result=descendants(doc,'sheet').filter(e=>!['hidden','veryHidden'].includes(attr(e,'state'))).map(sheet=>{
    const sheetDoc=pkg.xml(rel.get(attr(sheet,'id'))||'');
    const rows=descendants(sheetDoc,'row').filter(r=>attr(r,'hidden')!=='1');
    return '<section class="sheet"><h2>'+escape(attr(sheet,'name'))+'</h2><table>'+rows.map(row=>{
      let prev=0;
      return '<tr>'+descendants(row,'c').map(cell=>{
        const col=(attr(cell,'r').match(/^[A-Z]+/)?.[0]||'').split('').reduce((n,c)=>26*n+c.charCodeAt(0)-64,0)||prev+1;
        const gap=col-prev-1;prev=col;
        const type=attr(cell,'t'),raw=text(cell,'v');
        const value=type==='s'?strings[Number(raw)]||'':type==='inlineStr'?text(cell,'t'):type==='b'?(raw==='1'?'TRUE':'FALSE'):(type && type!=='n'?raw:formatNumber(raw,+attr(cell,'s'))) || (first(cell,'f')?'='+text(cell,'f'):'');
        return (gap>0?'<td colspan="'+Math.min(1000,gap)+'"></td>':'')+'<td>'+escape(value)+'</td>';
      }).join('')+'</tr>';
    }).join('')+'</table></section>';
  });
  if(!result.length) throw Error('empty');
  return frame(result.join(''),'@page{size:A4 landscape;margin:10mm}table{max-width:100%;font-size:9pt}','Excel');
}
export function documentPrint(id:string,bytes:Uint8Array,title:string) {
  if(!bytes.length) throw Error('empty');
  if(bytes.length>16*1024*1024) throw Error('large');
  if(id==='fromhtml') return htmlPrint(new TextDecoder().decode(bytes),title);
  const pkg=readPackage(bytes,id==='fromword');
  if(id==='fromword') return wordPrint(pkg,title);
  if(id==='frompowerpoint') return slides(pkg);
  if(id==='fromexcel') return workbook(pkg);
  throw Error('format');
}
