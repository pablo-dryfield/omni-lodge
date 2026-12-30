import {mcpOwnAccessRoute} from '../mcp/ownAccessPolicy';
import {productScopedApiRoute} from '../productScopedApiPolicy';
import {externalPortalApiAllowed} from '../../middleware/externalPortalApiBoundary';
const id='12345678-1234-1234-1234-123456789abc';
test('all account types can manage only their own explicitly defined connection routes',()=>{
  for(const [method,path] of [['GET','/api/mcp/manage/connections'],['DELETE',`/api/mcp/manage/connections/${id}`],['GET',`/api/mcp/manage/authorization/${id}`],['POST',`/api/mcp/manage/authorization/${id}`],['GET',`/api/mcp/manage/actions/${id}`],['POST',`/api/mcp/manage/actions/${id}`]]){
    expect(mcpOwnAccessRoute(method,path)).toBe(true);
    expect(externalPortalApiAllowed(method,path)).toBe(true);
    expect(productScopedApiRoute(method,path)).toEqual({resource:'mcp-own-access',passthrough:true});
  }
});
test('the self-service exception cannot grant access to tool execution, admin controls or future endpoints',()=>{
  for(const [method,path] of [['POST','/api/mcp'],['GET','/api/mcp/manage/secrets'],['POST','/api/mcp/manage/connections'],['GET',`/api/mcp/manage/connections/${id}/tokens`],['POST',`/api/mcp/manage/authorization/${id}/approve-anything`]]){
    expect(mcpOwnAccessRoute(method,path)).toBe(false);
    expect(externalPortalApiAllowed(method,path)).toBe(false);
    expect(productScopedApiRoute(method,path)).toBeNull();
  }
});
