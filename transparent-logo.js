// Render the existing JPEG as a transparent PNG without redrawing the church logo.
(() => {
 const img=document.getElementById("brandLogo");
 if(!img)return;
 const source=img.getAttribute("src");
 function convert(){
  if(img.dataset.transparent==="true"||!img.naturalWidth)return;
  try{
   const canvas=document.createElement("canvas"),scale=Math.min(1,256/Math.max(img.naturalWidth,img.naturalHeight));
   canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
   const ctx=canvas.getContext("2d",{willReadFrequently:true});if(!ctx)return;
   ctx.drawImage(img,0,0,canvas.width,canvas.height);
   const pixels=ctx.getImageData(0,0,canvas.width,canvas.height),d=pixels.data;
   // Remove the white matte while retaining antialiased colored edges.
   for(let i=0;i<d.length;i+=4){
    const min=Math.min(d[i],d[i+1],d[i+2]),max=Math.max(d[i],d[i+1],d[i+2]);
    const opacity=min>=245&&max-min<12?0:1-min/255;
    if(opacity<=0){d[i+3]=0;continue;}
    for(let c=0;c<3;c++)d[i+c]=Math.max(0,Math.min(255,Math.round((d[i+c]-255*(1-opacity))/opacity)));
    d[i+3]=Math.round(255*opacity);
   }
   ctx.putImageData(pixels,0,0);
   const png=canvas.toDataURL("image/png");
   if(!png.startsWith("data:image/png"))return;
   img.dataset.transparent="true";img.src=png;
  }catch(e){console.warn("Transparent logo unavailable",e);}
 }
 img.addEventListener("load",convert);
 if(img.complete)convert();
})();
