import {deflateSync,inflateSync} from 'node:zlib';
import {z} from 'zod';

const kinds=['TABLE','ROW','HEADING','CHART','PANEL','TAB'] as const;
export const visionLayoutSchema=z.array(z.object({kind:z.enum(kinds),x:z.number().int().min(0).max(99),y:z.number().int().min(0).max(99),w:z.number().int().min(1).max(100),h:z.number().int().min(1).max(100)}).strict().refine(b=>b.x+b.w<=100&&b.y+b.h<=100)).max(80);
export type VisionLayout=z.infer<typeof visionLayoutSchema>;
const colors:Record<typeof kinds[number],number[]>={TABLE:[71,85,105],ROW:[148,163,184],HEADING:[15,118,110],CHART:[124,58,237],PANEL:[37,99,235],TAB:[180,83,9]};
function crc32(b:Buffer){let c=0xffffffff;for(const v of b){c^=v;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;}
function chunk(name:string,data:Buffer){const type=Buffer.from(name),out=Buffer.alloc(12+data.length);out.writeUInt32BE(data.length);type.copy(out,4);data.copy(out,8);out.writeUInt32BE(crc32(Buffer.concat([type,data])),8+data.length);return out;}
/** Generates a fixed-size PNG from allowlisted geometry. No screenshot, page text or external bytes accepted. */
export function renderVisionImage(input:unknown):string{
 const layout=visionLayoutSchema.parse(input),w=640,h=360,stride=w*3+1,raw=Buffer.alloc(stride*h,255);
 for(let y=0;y<h;y++)raw[y*stride]=0;
 for(const b of layout){const x0=Math.floor(b.x*w/100),y0=Math.floor(b.y*h/100),x1=Math.min(w-1,Math.ceil((b.x+b.w)*w/100)-1),y1=Math.min(h-1,Math.ceil((b.y+b.h)*h/100)-1),color=colors[b.kind]!;
 for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){if(x-x0>1&&x1-x>1&&y-y0>1&&y1-y>1)continue;const p=y*stride+1+x*3;raw[p]=color[0]!;raw[p+1]=color[1]!;raw[p+2]=color[2]!;}}
 const header=Buffer.alloc(13);header.writeUInt32BE(w);header.writeUInt32BE(h,4);header[8]=8;header[9]=2;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]).toString('base64');
}

/** Accept bounded browser RGB/RGBA PNGs, verify chunks and strip all metadata. */
export function validateVisionScreenshot(input:string):string{
 if(!/^[A-Za-z0-9+/]+={0,2}$/.test(input)||input.length>1_400_000)throw Error('PNG inválido ou grande demais');
 const bytes=Buffer.from(input,'base64');
 if(bytes.toString('base64')!==input||bytes.length<57||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))throw Error('PNG inválido');
 let offset=8,header:Buffer|null=null,ended=false,dataEnded=false;const data:Buffer[]=[];
 while(offset<bytes.length){
  if(offset+12>bytes.length)throw Error('PNG truncado');
  const size=bytes.readUInt32BE(offset),end=offset+12+size;
  if(end>bytes.length)throw Error('PNG truncado');
  const type=bytes.toString('ascii',offset+4,offset+8),body=bytes.subarray(offset+8,end-4);
  if(crc32(bytes.subarray(offset+4,end-4))!==bytes.readUInt32BE(end-4))throw Error('CRC PNG inválido');
  if(!header&&type!=='IHDR')throw Error('Cabeçalho PNG ausente');
  if(type==='IHDR'){
   if(header||offset!==8||size!==13)throw Error('Cabeçalho PNG inválido');
   header=body;const width=body.readUInt32BE(0),height=body.readUInt32BE(4);
   if(!width||!height||width>1280||height>1280||width*height>921600||body[8]!==8||![2,6].includes(body[9]!)||body[10]!==0||body[11]!==0||body[12]!==0)throw Error('Dimensões ou formato PNG não suportado');
  }else if(type==='IDAT'){
   if(dataEnded)throw Error('Dados PNG fora de ordem');data.push(body);
  }else if(type==='IEND'){
   if(size||!data.length||end!==bytes.length)throw Error('Final PNG inválido');ended=true;
  }else{
   if(!/^[a-z][A-Za-z]{3}$/.test(type)||['acTL','fcTL','fdAT'].includes(type))throw Error('Chunk PNG não suportado');
   if(data.length)dataEnded=true;
  }
  offset=end;
 }
 if(!header||!ended||!data.length)throw Error('PNG incompleto');
 const stride=header.readUInt32BE(0)*(header[9]===6?4:3)+1,height=header.readUInt32BE(4);
 const pixels=inflateSync(Buffer.concat(data),{maxOutputLength:stride*height});
 if(pixels.length!==stride*height)throw Error('Pixels PNG incompletos');
 for(let y=0;y<height;y++)if(pixels[y*stride]!>4)throw Error('Filtro PNG inválido');
 return Buffer.concat([bytes.subarray(0,8),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]).toString('base64');
}
