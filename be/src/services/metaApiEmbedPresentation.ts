import sanitizeHtml from 'sanitize-html';

/** A static preview never executes a script or embeds a remote iframe. */
export function metaEmbedPresentation(value:unknown):string|null{
  if(typeof value!=='string'||value.length>100000)return null;
  return sanitizeHtml(value,{allowedTags:['blockquote','div','a','p','span','br','strong','em'],allowedAttributes:{a:['href'],blockquote:['class']},
    transformTags:{a:(_tag,attributes)=>{
      let href='';try{const u=new URL(attributes.href??'');if(u.protocol==='https:'&&['instagram.com','www.instagram.com','facebook.com','www.facebook.com','threads.com','www.threads.com','threads.net','www.threads.net'].includes(u.hostname))href=u.href;}catch{/* Drop unsafe links. */}
      const attribs:Record<string,string>={};if(href)attribs.href=href;
      return {tagName:'a',attribs};
    }},allowedSchemes:['https'],allowProtocolRelative:false});
}
