// @biscuit-ts/marquetry: the Biscuit catalog for Marquetry, and tool components for its chat.
export {
  MAX_LIST_RECORDS,
  biscuitCatalog,
  biscuitDefinitions,
  type BiscuitComponentName,
  type BiscuitDefinitions,
  type BiscuitInlineRecord,
  type BiscuitProps,
  type BiscuitRefProps,
} from './catalog.ts'
export { biscuitComponents, biscuitRegistry } from './registry.ts'
export {
  TOOL_ENTRIES,
  biscuitPrompt,
  biscuitPromptFor,
  biscuitPromptRules,
  type BiscuitPromptOptions,
} from './prompt.ts'

export {
  BiscuitApproval,
  BiscuitConnectionStatus,
  BiscuitEventCard,
  BiscuitLinkedRecords,
  BiscuitMessageCard,
  BiscuitPersonCard,
  BiscuitRecordCard,
  BiscuitRecordList,
  BiscuitRepoCard,
  BiscuitThreadCard,
  BiscuitWorkItemCard,
} from './components/cards.gts'

export {
  biscuitToolComponentFor,
  biscuitToolComponents,
  biscuitToolComponentsFor,
  type BiscuitToolComponent,
} from './tool-components.ts'
export {
  BiscuitActionTool,
  BiscuitLinksTool,
  BiscuitRecordTool,
  BiscuitRecordsTool,
  type BiscuitToolPart,
  type BiscuitToolSignature,
} from './components/tools.gts'
export {
  hasCursor,
  linksOf,
  readToolResult,
  recordsOf,
  type BiscuitToolView,
  type ToolRecord,
} from './tool-result.ts'
export { MAX_LINKED_RECORDS, groupLinks, type LinkGroup, type LinkedItem } from './links.ts'
