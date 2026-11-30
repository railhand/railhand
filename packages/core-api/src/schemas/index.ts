import { AgentResultSchema } from './agent-result.ts';
import { FindingsSchema } from './findings.ts';
import { BestPracticesUpdateSchema, KnowledgeRefreshSchema, RepoKnowledgeSchema } from './knowledge.ts';
import { LeadDecisionSchema } from './lead-decision.ts';
import { PlanSchema } from './plan.ts';
import { PrCommentSchema, PrDescriptionSchema } from './pull-request.ts';
import { RequirementsReviewSchema } from './requirements-review.ts';
import { SpecSchema } from './spec.ts';

export * from './agent-result.ts';
export * from './common.ts';
export * from './findings.ts';
export * from './knowledge.ts';
export * from './lead-decision.ts';
export * from './plan.ts';
export * from './pull-request.ts';
export * from './requirements-review.ts';
export * from './spec.ts';

/** All output schemas by ID (core-api section 3.5). The IDs are the file names of `schemas/`. */
export const outputSchemas = {
  'requirements-review': RequirementsReviewSchema,
  spec: SpecSchema,
  findings: FindingsSchema,
  plan: PlanSchema,
  'agent-result': AgentResultSchema,
  'pr-description': PrDescriptionSchema,
  'pr-comment': PrCommentSchema,
  'lead-decision': LeadDecisionSchema,
  'repo-knowledge': RepoKnowledgeSchema,
  'knowledge-refresh': KnowledgeRefreshSchema,
  'best-practices-update': BestPracticesUpdateSchema,
} as const;

/** The ID of an output schema. */
export type OutputSchemaId = keyof typeof outputSchemas;

/** The IDs of all output schemas. */
export const OUTPUT_SCHEMA_IDS = Object.keys(outputSchemas) as OutputSchemaId[];
