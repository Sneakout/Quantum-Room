export type GoogleUser={id:string;primaryEmail:string;name?:{fullName?:string};suspended?:boolean;orgUnitPath?:string;organizations?:Array<{title?:string;department?:string;location?:string;costCenter?:string;primary?:boolean}>;customSchemas?:Record<string,unknown>;customerId?:string};
export type GoogleOrgUnit={orgUnitId:string;name:string;description?:string;orgUnitPath:string;parentOrgUnitId?:string;parentOrgUnitPath?:string};
export type GoogleGroup={id:string;email:string;name?:string;description?:string};
export type GoogleMember={id:string;email?:string;type:"USER"|"GROUP"|"CUSTOMER";role?:string;status?:string};
export function customSchemaValues(user:GoogleUser,names:string[]){if(!names.length)return user.customSchemas??{};return Object.fromEntries(names.filter(name=>user.customSchemas?.[name]!==undefined).map(name=>[name,user.customSchemas?.[name]]));}
export function primaryOrganization(user:GoogleUser){return user.organizations?.find(x=>x.primary)??user.organizations?.[0]??{};}
export function safeGoogleAdminUrl(value:string){const url=new URL(value,"https://admin.googleapis.com");if(url.protocol!=="https:"||url.hostname!=="admin.googleapis.com")throw new Error("Google returned an unsafe continuation URL.");return url;}
