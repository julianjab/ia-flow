// `Condition` es pura y vive en `@ia-flow/rules` (también la usa la web para sus dashboards).
export type {
  ConditionCatalog,
  ConditionGroup,
  ConditionLeaf,
  ConditionNot,
  ConditionOp,
  ConditionRef,
  ConditionRow,
  NamedCondition,
} from '@ia-flow/rules'
export { Condition, checkCatalog, refsOf, resolveRefs } from '@ia-flow/rules'
