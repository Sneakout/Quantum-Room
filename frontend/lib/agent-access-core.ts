export function mayUseOrganizationWideAgentData(role:string){return role==="owner"||role==="admin"}
export function requiresIdentifiedPrincipal(userId:string|undefined|null){return Boolean(userId)}
export function decideMeetingAccess(input:{isAdministrator:boolean;isHost:boolean;isParticipant:boolean;hasActiveDelegation:boolean}){return input.isAdministrator||input.isHost||input.isParticipant||input.hasActiveDelegation}
