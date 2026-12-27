export type MetaFeatureId='ads'|'reporting'|'leads'|'app-ads'|'threads'|'ads-mcp'|'audience-network'|'catalog'|'messenger'|'fundraisers'|'instagram'|'live-video'|'embeds'|'pages';
export type MetaCredential='user'|'page'|'system'|'instagram'|'threads'|'app';
export type MetaPreset={id:string;name:string;method:'GET'|'POST'|'DELETE';path:string;query?:Record<string,string>;body?:Record<string,unknown>;scopes?:string[]};
export type MetaFeature={id:MetaFeatureId;name:string;description:string;host:'facebook'|'threads'|'instagram'|'mcp';credential:MetaCredential;scopes:string[];docs:string;presets:MetaPreset[];prerequisite?:string};
const read=(id:string,name:string,path:string,fields:string):MetaPreset=>({id,name,method:'GET',path,query:{fields,limit:'25'}});
export const META_API_FEATURES:MetaFeature[]=[
  {id:'ads',name:'Ads Management',description:'Campaigns, ad sets, creatives and ads',host:'facebook',credential:'user',scopes:['ads_management'],docs:'https://developers.facebook.com/docs/marketing-apis/',presets:[
    read('campaigns','List Campaigns','{asset}/campaigns','id,name,status,effective_status,objective,daily_budget,lifetime_budget'),
    read('adsets','List Ad Sets','{asset}/adsets','id,name,status,campaign_id,daily_budget,lifetime_budget'),read('ads','List Ads','{asset}/ads','id,name,status,adset_id,creative'),
    {id:'create-campaign',name:'Create Paused Campaign',method:'POST',path:'{asset}/campaigns',body:{name:'New campaign',objective:'OUTCOME_TRAFFIC',status:'PAUSED',special_ad_categories:[]}},
    {id:'create-adset',name:'Create Paused Ad Set',method:'POST',path:'{asset}/adsets',body:{name:'New ad set',campaign_id:'',status:'PAUSED',daily_budget:0,billing_event:'IMPRESSIONS',optimization_goal:'LINK_CLICKS',targeting:{}}},
    {id:'update-object',name:'Update Selected Object',method:'POST',path:'{resource}',body:{status:'PAUSED'}},{id:'delete-object',name:'Delete Selected Object',method:'DELETE',path:'{resource}'},
  ]},
  {id:'reporting',name:'Ads Reporting',description:'Performance, breakdowns, attribution and exports',host:'facebook',credential:'user',scopes:['ads_read'],docs:'https://developers.facebook.com/docs/marketing-api/insights/',presets:[
    {id:'insights',name:'Campaign Performance',method:'GET',path:'{asset}/insights',query:{fields:'campaign_id,campaign_name,impressions,clicks,spend,actions,action_values',level:'campaign',date_preset:'last_7d',limit:'25'}},
    {id:'daily',name:'Daily Performance',method:'GET',path:'{asset}/insights',query:{fields:'date_start,date_stop,impressions,clicks,spend,actions,action_values',time_increment:'1',date_preset:'last_30d',limit:'100'}},
    read('activities','Activity Log','{asset}/activities','event_time,event_type,translated_event_type,actor_name,object_name,extra_data'),
  ]},
  {id:'leads',name:'Lead Ads',description:'Lead forms and authorized lead retrieval',host:'facebook',credential:'page',scopes:['leads_retrieval'],docs:'https://developers.facebook.com/docs/marketing-api/guides/lead-ads/retrieving/',presets:[
    read('forms','List Lead Forms','{asset}/leadgen_forms','id,name,status,created_time'),read('leads','Read Form Leads','{resource}/leads','id,created_time,field_data,ad_id,form_id'),
  ]},
  {id:'app-ads',name:'App Promotion',description:'App assets and promotion campaigns',host:'facebook',credential:'user',scopes:['ads_management'],docs:'https://developers.facebook.com/docs/development/create-an-app/app_install_ads_use_case/',prerequisite:'An eligible registered app and its platform/store configuration are required. This control center does not install an advertising SDK into another app.',presets:[
    read('apps','Business Apps','{asset}/owned_apps','id,name,link'),
    {id:'create-app-campaign',name:'Create Paused App Campaign',method:'POST',path:'{asset}/campaigns',body:{name:'New app campaign',objective:'OUTCOME_APP_PROMOTION',status:'PAUSED',special_ad_categories:[]}},
  ]},
  {id:'threads',name:'Threads',description:'Profiles, publishing, replies, moderation and insights',host:'threads',credential:'threads',scopes:['threads_basic'],docs:'https://developers.facebook.com/docs/threads/',presets:[
    read('profile','Profile','me','id,username,threads_profile_picture_url,threads_biography'),read('posts','Published Threads','me/threads','id,text,media_type,media_url,permalink,timestamp'),
    {id:'prepare-text',name:'Prepare Text Thread',method:'POST',path:'me/threads',body:{media_type:'TEXT',text:''},scopes:['threads_content_publish']},
    {id:'publish',name:'Publish Prepared Thread',method:'POST',path:'me/threads_publish',body:{creation_id:''},scopes:['threads_content_publish']},
    read('replies','Read Replies','{resource}/replies','id,text,timestamp,username'),
    {id:'moderate',name:'Moderate Reply',method:'POST',path:'{resource}/manage_reply',body:{hide:true},scopes:['threads_manage_replies']},
    {id:'insights',name:'Post Insights',method:'GET',path:'{resource}/insights',query:{metric:'views,likes,replies,reposts,quotes'},scopes:['threads_manage_insights']},
  ]},
  {id:'ads-mcp',name:'Ads MCP',description:'Discover and invoke official Meta advertising tools',host:'mcp',credential:'user',scopes:['ads_mcp_management'],docs:'https://developers.facebook.com/documentation/ads-commerce/ads-ai-connectors/ads-mcp-server/ads-mcp-server-overview/',presets:[]},
  {id:'audience-network',name:'Audience Network',description:'Eligible app monetization assets and API reporting',host:'facebook',credential:'user',scopes:['read_audience_network_insights'],docs:'https://developers.facebook.com/docs/audience-network/',prerequisite:'Meta Audience Network eligibility and a supported mobile app are required. Enabling this use case does not create eligibility or monetize this website.',presets:[
    read('apps','Business Apps','{asset}/owned_apps','id,name,link'),
    {id:'analytics',name:'App Monetization Analytics',method:'GET',path:'{asset}/adnetworkanalytics',query:{aggregation_period:'day',metrics:'fb_ad_network_revenue,fb_ad_network_imp,fb_ad_network_click'}},
  ]},
  {id:'catalog',name:'Products & Catalogs',description:'Catalogs, products, feeds, uploads and batch operations',host:'facebook',credential:'user',scopes:['catalog_management'],docs:'https://developers.facebook.com/docs/marketing-api/catalog/',presets:[
    read('catalogs','Business Catalogs','{asset}/owned_product_catalogs','id,name'),read('products','Catalog Products','{asset}/products','id,retailer_id,name,price,currency,availability,image_url,url'),
    read('feeds','Product Feeds','{asset}/product_feeds','id,name,schedule'),
    {id:'create-product',name:'Create Product',method:'POST',path:'{asset}/products',body:{retailer_id:'',name:'',description:'',availability:'in stock',condition:'new',price:0,currency:'PLN',image_url:'',url:''}},
    {id:'update-product',name:'Update Product',method:'POST',path:'{resource}',body:{availability:'in stock'}},{id:'delete-product',name:'Delete Product',method:'DELETE',path:'{resource}'},
    {id:'feed-upload',name:'Upload Product Feed URL',method:'POST',path:'{resource}/uploads',body:{url:''}},
  ]},
  {id:'messenger',name:'Messenger',description:'Page conversations, messages and replies',host:'facebook',credential:'page',scopes:['pages_messaging'],docs:'https://developers.facebook.com/docs/messenger-platform/',prerequisite:'Meta messaging windows and approved tags apply. The API can reject messages outside the permitted window; an enabled token is not permission to bypass those rules.',presets:[
    read('conversations','Conversations','{asset}/conversations','id,updated_time,participants'),read('messages','Conversation Messages','{resource}/messages','id,created_time,from,to,message,attachments'),
    {id:'reply',name:'Reply to Customer',method:'POST',path:'{asset}/messages',body:{messaging_type:'RESPONSE',recipient:{id:''},message:{text:''}}},
  ]},
  {id:'fundraisers',name:'Fundraisers',description:'Eligible fundraiser resources and management',host:'facebook',credential:'user',scopes:['manage_fundraisers'],docs:'https://developers.facebook.com/docs/fundraiser-api/',prerequisite:'Fundraising availability depends on Meta eligibility, supported organizations and region. No fundraising transaction is created automatically.',presets:[
    read('fundraisers','Fundraisers','{asset}/fundraisers','id,title,description,goal_amount,amount_raised,goal_currency,end_time'),
  ]},
  {id:'instagram',name:'Instagram',description:'Media, publishing, comments, messages and insights',host:'facebook',credential:'page',scopes:['instagram_basic'],docs:'https://developers.facebook.com/docs/instagram-platform/',presets:[
    read('profile','Profile & Totals','{asset}','id,username,media_count,followers_count,follows_count'),read('media','Published Media','{asset}/media','id,caption,media_type,media_product_type,permalink,media_url,thumbnail_url,timestamp'),
    read('comments','Media Comments','{resource}/comments','id,text,timestamp,username'),
    {id:'prepare-image',name:'Prepare Image Post',method:'POST',path:'{asset}/media',body:{image_url:'',caption:''},scopes:['instagram_content_publish']},
    {id:'prepare-reel',name:'Prepare Reel',method:'POST',path:'{asset}/media',body:{media_type:'REELS',video_url:'',caption:'',share_to_feed:true},scopes:['instagram_content_publish']},
    {id:'publish',name:'Publish Prepared Media',method:'POST',path:'{asset}/media_publish',body:{creation_id:''},scopes:['instagram_content_publish']},
    {id:'reply-comment',name:'Reply to Comment',method:'POST',path:'{resource}/replies',body:{message:''},scopes:['instagram_manage_comments']},
    {id:'moderate-comment',name:'Hide Comment',method:'POST',path:'{resource}',body:{hide:true},scopes:['instagram_manage_comments']},
    {id:'insights',name:'Media Insights',method:'GET',path:'{resource}/insights',query:{metric:'views,reach,total_interactions'},scopes:['instagram_manage_insights']},
    {id:'conversations',name:'Instagram Conversations',method:'GET',path:'{asset}/conversations',query:{platform:'instagram',fields:'id,updated_time,participants'},scopes:['instagram_manage_messages']},
  ]},
  {id:'live-video',name:'Live Video',description:'Live video resources, scheduling and management',host:'facebook',credential:'page',scopes:['publish_video'],docs:'https://developers.facebook.com/docs/live-video-api/',presets:[
    read('live-videos','Live Videos','{asset}/live_videos','id,title,status,creation_time'),
    {id:'create-live',name:'Create Live Video Resource',method:'POST',path:'{asset}/live_videos',body:{title:'',description:'',status:'UNPUBLISHED'}},
    {id:'end-live',name:'End Live Video',method:'POST',path:'{resource}',body:{end_live_video:true}},
  ]},
  {id:'embeds',name:'Embeds',description:'Official Facebook and Instagram embedded posts',host:'facebook',credential:'app',scopes:[],docs:'https://developers.facebook.com/docs/instagram-platform/oembed/',prerequisite:'Public posts must permit embedding. oEmbed data is used only for front-end presentation, never analytics.',presets:[
    {id:'instagram-embed',name:'Instagram Embed',method:'GET',path:'instagram_oembed',query:{url:'',omitscript:'true',fields:'html'}},
    {id:'facebook-post-embed',name:'Facebook Post Embed',method:'GET',path:'oembed_post',query:{url:'',omitscript:'true'}},
  ]},
  {id:'pages',name:'Facebook Page',description:'Page content, albums, photos, comments, moderation and insights',host:'facebook',credential:'page',scopes:['pages_read_engagement'],docs:'https://developers.facebook.com/docs/pages-api/',presets:[
    read('profile','Page Details','{asset}','id,name,username,link,followers_count'),read('posts','Page Posts','{asset}/posts','id,message,created_time,permalink_url'),read('albums','Photo Albums','{asset}/albums','id,name,count,created_time'),
    read('photos','Album Photos','{resource}/photos','id,name,images,created_time'),
    {id:'publish-post',name:'Publish Page Post',method:'POST',path:'{asset}/feed',body:{message:''},scopes:['pages_manage_posts']},
    {id:'publish-photo',name:'Publish Photo URL',method:'POST',path:'{asset}/photos',body:{url:'',caption:''},scopes:['pages_manage_posts']},
    {id:'reply',name:'Reply to Comment',method:'POST',path:'{resource}/comments',body:{message:''},scopes:['pages_manage_engagement']},
    {id:'insights',name:'Page Insights',method:'GET',path:'{asset}/insights',query:{metric:'page_post_engagements',period:'day'},scopes:['read_insights']},
    {id:'delete-object',name:'Delete Selected Object',method:'DELETE',path:'{resource}',scopes:['pages_manage_posts']},
  ]},
];
