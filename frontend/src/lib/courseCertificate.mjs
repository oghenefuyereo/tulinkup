// Render user text through the browser font stack. The PDF embeds only JPEG pixels
// and a hex-encoded link to the verification page.
export function certificatePdf(jpeg,url){
  const chunks=[],offsets=[0],encode=new TextEncoder();
  let size=0;
  function put(value){
    const bytes=typeof value==="string"?encode.encode(value):value;
    chunks.push(bytes);size+=bytes.length;
  }
  function object(id,value){
    offsets[id]=size;put(id+" 0 obj\n"+value+"\nendobj\n");
  }
  put("%PDF-1.4\n");
  object(1,"<< /Type /Catalog /Pages 2 0 R >>");
  object(2,"<< /Type /Pages /Count 1 /Kids [3 0 R] >>");
  object(3,"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 900 600] /Resources << /XObject << /Art 4 0 R >> >> /Contents 5 0 R /Annots [6 0 R] >>");
  offsets[4]=size;
  put("4 0 obj\n<< /Type /XObject /Subtype /Image /Width 2400 /Height 1600 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length "+jpeg.length+" >>\nstream\n");
  put(jpeg);put("\nendstream\nendobj\n");
  const drawing="q 900 0 0 600 0 0 cm /Art Do Q\n";
  object(5,"<< /Length "+drawing.length+" >>\nstream\n"+drawing+"endstream");
  const hex=Array.from(encode.encode(url),b=>b.toString(16).padStart(2,"0")).join("");
  object(6,"<< /Type /Annot /Subtype /Link /Rect [40 39 860 73] /Border [0 0 0] /A << /S /URI /URI <"+hex+"> >> >>");
  const start=size;
  put("xref\n0 7\n0000000000 65535 f \n");
  for(const n of offsets.slice(1))put(String(n).padStart(10,"0")+" 00000 n \n");
  put("trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n"+start+"\n%%EOF\n");
  return new Blob(chunks,{type:"application/pdf"});
}
export async function saveCertificate(cert,url){
  const canvas=document.createElement("canvas");
  canvas.width=2400;canvas.height=1600;
  const ctx=canvas.getContext("2d"),blue="#173472",gold="#ecc01b";
  ctx.fillStyle=blue;ctx.fillRect(0,0,2400,1600);
  ctx.fillStyle="#fffefa";ctx.fillRect(46,46,2308,1508);
  ctx.strokeStyle=gold;ctx.lineWidth=4;ctx.strokeRect(72,72,2256,1456);
  ctx.textAlign="center";
  function line(value,y,size,bold=false,color=blue,x=1200){
    ctx.fillStyle=color;ctx.font=(bold?"bold ":"")+size+"px Arial, sans-serif";
    ctx.fillText(value,x,y,2060);
  }
  const logo=new Image();logo.src="/images/logo.svg";
  try{
    await logo.decode();
    const mark=document.createElement("canvas");mark.width=216;mark.height=172;
    const paint=mark.getContext("2d");paint.drawImage(logo,0,0,216,172);
    paint.globalCompositeOperation="source-in";paint.fillStyle=gold;paint.fillRect(0,0,216,172);
    ctx.drawImage(mark,964,135,108,86);
  }catch{/* Keep the wordmark. */}
  line("TuLinkUp",207,78,true,blue,1268);
  line("C E R T I F I C A T E   O F   C O M P L E T I O N",360,47,true);
  ctx.fillStyle=gold;ctx.fillRect(1090,418,220,8);
  line("Presented to",550,48);
  line(cert.name,705,112,true);
  line("for completing the course",835,46);
  line(cert.title,976,85,true);
  line("Issued "+new Date(cert.issuedAt).toLocaleDateString("en-CA",{dateStyle:"long",timeZone:"UTC"}),1142,45);
  line("Certificate ID   "+cert.id,1282,37,true);
  line(url,1432,32,false,"#26469b");
  const image=await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",0.95));
  if(!image)throw new Error("Unable to prepare PDF.");
  const file=certificatePdf(new Uint8Array(await image.arrayBuffer()),url);
  const anchor=document.createElement("a");
  anchor.href=URL.createObjectURL(file);anchor.download="TuLinkUp-"+cert.id+".pdf";anchor.click();
  setTimeout(()=>URL.revokeObjectURL(anchor.href),60000);
}
