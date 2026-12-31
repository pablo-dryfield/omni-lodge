import {assertMcpApiRequest,redactMcpResult} from '../mcp/safety';
import {canonicalJson,apiRequestDigest} from '../mcp/canonicalJson';
test('compiled routes cannot become a SQL, credential, OAuth or external-host proxy',()=>{
  for(const path of ['/api/mcp/manage/actions/1','https://bad.invalid/api/x','/api/x/../sql-helper','/api/sql-helper/run','/api/system-management/exec','/api/x/%2fsecret','/api/x\\secret','/api/x?access_token=secret'])expect(()=>assertMcpApiRequest('POST',path,{})).toThrow();
  for(const body of [{password:'value'},{nested:{client_secret:'value'}},{items:[{sql:'select 1'}]},{command:'whoami'}])expect(()=>assertMcpApiRequest('POST','/api/bookings/1/local-actions/amend',body)).toThrow();
  expect(()=>assertMcpApiRequest('POST','/api/bookings/1/local-actions/amend',{pickupDate:'2026-12-31',pickupTime:'19:30',reason:'Change departure'})).not.toThrow();
});
test('business result redaction preserves authorized customers and amounts without credentials',()=>{
  const data=redactMcpResult({guestEmail:'guest@example.invalid',guestPhone:'+48123456789',paid:300,iban:'PL123',nested:{access_token:'secret',refreshToken:'secret',passwordHash:'secret',firstName:'Pablo'},config:{isSecret:true,value:'secret',label:'Configured secret'},text:'Bearer omcp_'+'a'.repeat(43)}) as Record<string,any>;
  expect(data.guestEmail).toBe('guest@example.invalid');expect(data.paid).toBe(300);expect(data.iban).toBe('PL123');expect(data.nested).toEqual({firstName:'Pablo'});expect(data.config.value).toBeUndefined();expect(data.text).not.toContain('omcp_');
  expect(redactMcpResult({note:'password=synthetic-secret API_KEY: synthetic-key'})).toEqual({note:'[credential removed] [credential removed]'});
  expect(redactMcpResult({url:'https://example.invalid/reset-password?token=synthetic',map:'https://maps.app.goo.gl/example',cart:'https://example.invalid/cart?shared=synthetic',campaign:'https://example.invalid/?utm_source=Google%20Ads'})).toEqual({url:'[credential-bearing link removed]',map:'https://maps.app.goo.gl/example',cart:'https://example.invalid/cart?shared=synthetic',campaign:'https://example.invalid/?utm_source=Google%20Ads'});
});
test('request bindings ignore object key order but distinguish actual values, method and query',()=>{
  expect(apiRequestDigest('POST','/api/x',{a:1,b:2})).toBe(apiRequestDigest('POST','/api/x',{b:2,a:1}));
  expect(apiRequestDigest('GET','/api/x',{})).toBe(apiRequestDigest('GET','/api/x',undefined));
  expect(apiRequestDigest('POST','/api/x',{a:1})).not.toBe(apiRequestDigest('POST','/api/x',{a:2}));
  expect(()=>canonicalJson(JSON.parse('{"__proto__":{"admin":true}}'))).toThrow();
  expect(()=>canonicalJson({a:Infinity})).toThrow();
});

test('native payment-method catalog foreign keys are preserved without admitting provider credentials',()=>{
  for(const id of [1,37,2147483647]){
    expect(()=>assertMcpApiRequest('POST','/api/channels',{paymentMethodId:id})).not.toThrow();
    expect(redactMcpResult({paymentMethodId:id,payment_method_id:id})).toEqual({paymentMethodId:id,payment_method_id:id});
  }
  for(const value of ['37','pm_synthetic',0,-1,1.5,2147483648,NaN,Infinity,null]){
    expect(()=>assertMcpApiRequest('POST','/api/channels',{paymentMethodId:value})).toThrow();
    expect(redactMcpResult({paymentMethodId:value})).toEqual({});
  }
  for(const body of [{stripePaymentMethodId:37},{stripePaymentMethodId:'pm_synthetic'},{cardNumber:1234567890123456},{nested:{paymentMethodId:'pm_synthetic'}}])expect(()=>assertMcpApiRequest('POST','/api/channels',body)).toThrow();
  expect(redactMcpResult({paymentMethodId:37,stripePaymentMethodId:37,cardNumber:1234567890123456,nested:{paymentMethodId:'pm_synthetic'}})).toEqual({paymentMethodId:37,nested:{}});
  expect(()=>assertMcpApiRequest('GET','/api/channels?paymentMethodId=37',undefined)).toThrow();
  expect(redactMcpResult({url:'https://example.invalid/?paymentMethodId=pm_synthetic'})).toEqual({url:'[credential-bearing link removed]'});
});

test('secret metadata cannot expose default, fallback or historical values through generic fields',()=>{
  for(const flag of ['isSecret','is_secret']){
    const secret={key:'PROVIDER_CREDENTIAL',label:'Provider credential',[flag]:true,isSet:true,maskedValue:'********',
      value:'synthetic-sensitive-current',raw_value:'synthetic-sensitive-raw',effectiveValue:'synthetic-sensitive-effective',
      previousValue:'synthetic-sensitive-previous',old_value:'synthetic-sensitive-old',newValue:'synthetic-sensitive-new',
      defaultValue:'synthetic-sensitive-default',fallback_value:'synthetic-sensitive-fallback'};
    const safe=redactMcpResult({configs:[secret]}) as {configs:Record<string,unknown>[]};
    expect(safe.configs[0]).toMatchObject({key:'PROVIDER_CREDENTIAL',label:'Provider credential',[flag]:true,isSet:true,maskedValue:'********'});
    expect(JSON.stringify(safe)).not.toContain('synthetic-sensitive-');
  }
  expect(redactMcpResult({isSecret:false,value:7,oldValue:6,defaultValue:5,fallbackValue:4})).toEqual({isSecret:false,value:7,oldValue:6,defaultValue:5,fallbackValue:4});
});
