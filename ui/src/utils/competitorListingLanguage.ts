export const competitorLanguageOptions = [
  { value:'en', label:'English' }, { value:'es', label:'Spanish' },
  { value:'fr', label:'French' }, { value:'it', label:'Italian' }, { value:'pt', label:'Portuguese' },
];
export function competitorListingLanguage(value:string):string|null {
  try {
    const url=new URL(value);
    if(!['civitatis.com','www.civitatis.com'].includes(url.hostname))return null;
    return ({en:'en',es:'es',ar:'es',mx:'es',fr:'fr',it:'it',pt:'pt',br:'pt'} as Record<string,string>)[url.pathname.split('/')[1]]??null;
  }catch{return null;}
}
export const competitorLanguageLabel=(url:string):string=>competitorLanguageOptions.find(l=>l.value===competitorListingLanguage(url))?.label??'';
