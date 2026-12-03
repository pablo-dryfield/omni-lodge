import { catalogueSnapshot, digest, signature, purgeBatches, validatePaths } from '../storefrontCacheRefreshProtocol';
import { isPublicCacheAddress, cacheJsonPost } from '../storefrontCacheRefreshHttp';
import type { StorefrontProduct } from '../../controllers/storefrontController';

const product = (override: Partial<StorefrontProduct> = {}): StorefrontProduct => ({ id:28,slug:'pub-crawl-28',name:'Pub Crawl',imageUrl:'https://media.krawlthroughkrakow.com/photo.webp',images:[],productType:{id:1,name:'Main Product'},price:{amount:120,currency:'PLN'},config:{},addons:[{id:1,name:'Shirt',description:null,imageUrl:null,price:null,maxPerAttendee:null,sortOrder:1,config:{},inventory:{tracked:true,availableQuantity:5,inStock:true,variantSelectionRequired:false,variants:[]}}],...override });
describe('public catalogue cache signals',()=>{
  it('ignores inventory-only changes during ordinary sales',()=>{
    const before=product();const after=product();after.addons[0].inventory.availableQuantity=0;after.addons[0].inventory.inStock=false;
    expect(catalogueSnapshot([before])).toEqual(catalogueSnapshot([after]));
  });
  it.each([{name:'New Pub Crawl'}, {imageUrl:'https://media.krawlthroughkrakow.com/new.webp'}, {price:{amount:130,currency:'PLN'}}, {config:{foo:'new'}}])('detects an editorial/media/price/configuration change %j',change=>{
    expect(catalogueSnapshot([product(change as Partial<StorefrontProduct>)])).not.toEqual(catalogueSnapshot([product()]));
  });
  it('detects removals and makes object/product key order immaterial',()=>{
    const a=product();const b=product({id:32,slug:'nye-pub-crawl-32'});
    expect(catalogueSnapshot([a,b])).toEqual(catalogueSnapshot([b,a]));
    expect(catalogueSnapshot([a,b]).revision).not.toBe(catalogueSnapshot([a]).revision);
    expect(digest({a:1,b:2})).toBe(digest({b:2,a:1}));
  });
  it('rejects duplicate identities, bad slugs and non-finite content',()=>{
    expect(()=>catalogueSnapshot([product(),product()])).toThrow();
    expect(()=>catalogueSnapshot([product({slug:'../checkout'})])).toThrow();
    expect(()=>catalogueSnapshot([product({price:{amount:NaN,currency:'PLN'}})])).toThrow();
  });
});
describe('scope and authentication',()=>{
  it.each(['/','/store2/','/store2/cart/','/store2/checkout/','/contact/','/staging/store2/pub-crawl-28/','/store2/../pub-crawl-28/','https://other.example/store2/pub-crawl-28/','/store2/pub-crawl-28/?all=1'])('rejects non-product production path %s',path=>expect(()=>validatePaths([path],'production')).toThrow());
  it('includes exact catalogue device variants while limiting product prefixes',()=>{
    const batches=purgeBatches(['/staging/store2/pub-crawl-28/'],'staging');
    expect(batches[0]).toEqual({prefixes:['krawlthroughkrakow.com/staging/store2/pub-crawl-28/','www.krawlthroughkrakow.com/staging/store2/pub-crawl-28/']});
    const catalogue=batches[1] as {files:unknown[]};expect(catalogue.files).toHaveLength(8);
    expect(JSON.stringify(batches)).not.toContain('purge_everything');
    expect(JSON.stringify(batches)).not.toContain('https://krawlthroughkrakow.com/store2/');
  });
  it('binds signatures to time and exact body bytes',()=>{
    expect(signature('fixture-only-secret','123','{}')).not.toBe(signature('fixture-only-secret','124','{}'));
    expect(signature('fixture-only-secret','123','{}')).not.toBe(signature('fixture-only-secret','123','{ }'));
  });
  it.each(['127.0.0.1','10.2.3.4','192.168.1.1','169.254.169.254','::1','::ffff:127.0.0.1','fd00::1','2001:db8::1'])('rejects private/special DNS address %s',address=>expect(isPublicCacheAddress(address)).toBe(false));
  it.each(['http://krawlthroughkrakow.com/wp-json/ktk-storefront-cache/v1/refresh','https://other.example/','https://krawlthroughkrakow.com/wp-admin/','https://api.cloudflare.com/client/v4/zones/other/purge_cache'])('rejects an unapproved destination without network %s',async url=>expect(cacheJsonPost(url,'{}',{})).rejects.toThrow());
});
