// `@biscuit-ts/dovetail/names` has no import. The server and the browser use the same names.
import { resourceType, roomName, sharedResourceType } from '@biscuit-ts/dovetail/names'

// The room of one repository, and the room of records with no scope.
export const repoRoom = roomName('org-1', 'github', 'acme/app') // 'biscuit/org-1/github:acme%2Fapp'
export const allRoom = roomName('org-1', 'github') // 'biscuit/org-1/github:all'

export const nativeType = resourceType('github', 'pull_request') // 'biscuit-github-pull-request'
export const sharedType = sharedResourceType('work-item') // 'biscuit-work-item'
