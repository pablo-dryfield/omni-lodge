import {mcpRedirectAllowed,parseMcpRedirects} from '../../config/mcpConfig';
test('callback wildcards cover one identifier under an exact approved host and path',()=>{
  const allowed=parseMcpRedirects(['https://chatgpt.com/connector/oauth/*']);
  expect(mcpRedirectAllowed('https://chatgpt.com/connector/oauth/example_123',allowed)).toBe(true);
  for(const url of ['https://chatgpt.com.attacker.invalid/connector/oauth/a','https://chatgpt.com/connector/oauth/a/b','https://chatgpt.com/connector/oauth/a?next=https://attacker.invalid','https://chatgpt.com/connector/oauth/%2f','https://user:password@chatgpt.com/connector/oauth/a'])expect(mcpRedirectAllowed(url,allowed)).toBe(false);
  expect(()=>parseMcpRedirects(['https://*.example.com/callback'])).toThrow();
  expect(()=>parseMcpRedirects(['https://example.com/*/callback'])).toThrow();
});
