/**
 * The sidebar groups a flow block can declare; the editor's pickers group blocks by them. A block
 * without one lands under Miscellaneous.
 */
export const FLOW_GROUPS = ['stream', 'chat', 'viewers', 'automation', 'system'] as const;
export type FlowGroup = (typeof FLOW_GROUPS)[number];
