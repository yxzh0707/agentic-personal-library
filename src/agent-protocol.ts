// Portable wire format. Discovery, request guards and transport code share
// these names and limits without opening a database or importing a host.
import { roles } from './parse.ts';

export type Props = Record<string, unknown>;
export const string = { type: 'string' };
export const boolean = { type: 'boolean' };
export const page = { type: 'integer', minimum: 1 };
export const choice = (...values: string[]) => ({ type: 'string', enum: values });
export const list = (items: unknown) => ({ type: 'array', items });
export const shape = (properties: Props, required: string[] = []) => ({
  type: 'object',
  properties,
  required,
  additionalProperties: false,
});
export const contractLimits = {
  searchDocuments: 4096,
  groupingSources: 500,
  selectionSources: 500,
  references: 16,
  quoteCharacters: 4096,
  messages: 10000,
  feedbackReferences: 4,
  feedbackQuoteUnits: 450,
  inspectBytes: 1024 * 1024,
} as const;
export const verificationRef = shape(
  {
    id: { type: 'string', pattern: '^[a-f0-9]{20}$' },
    revision: page,
    part: page,
    quote: { type: 'string', minLength: 1, maxLength: contractLimits.quoteCharacters },
    role: choice(...roles),
    sourceVersion: { type: 'string', pattern: '^[a-f0-9]{64}$' },
  },
  ['id', 'revision', 'part', 'quote'],
);
export const feedbackRef = shape(
  {
    ...verificationRef.properties,
    quote: { ...string, minLength: 1, maxLength: contractLimits.feedbackQuoteUnits },
  },
  verificationRef.required,
);
export const trialId = { ...string, pattern: '^[a-f0-9]{32}$' };
export const trialVerdict = choice('considered', 'supports', 'challenges', 'unclear');
export const message = shape(
  {
    role: { ...string, minLength: 1, maxLength: 64 },
    content: { ...string, minLength: 1 },
    timestamp: { ...string, format: 'date-time' },
    turn: { ...string, minLength: 1, maxLength: 128 },
  },
  ['role', 'content'],
);

// Describe stable response fields. Clients must tolerate additional metadata.
// Older MCP revisions receive the same JSON serialized as text.
const count = { type: 'integer', minimum: 0 };
const result = (properties: Props, required = Object.keys(properties)) => ({
  type: 'object',
  properties,
  required,
});
const identity = {
  id: verificationRef.properties.id,
  revision: page,
  title: string,
  parts: page,
  sourceVersion: verificationRef.properties.sourceVersion,
};
const cited = result({
  ...identity,
  kind: { const: 'source' },
  role: choice(...roles),
  part: page,
  text: string,
  location: string,
});
const decision = result({
  id: string,
  kind: choice('study', 'annotation', 'observation', 'experience'),
  status: { const: 'approved' },
  title: string,
  part: count,
  text: string,
  location: string,
  pins: list(result({ id: identity.id, revision: page, part: page })),
});
const evidence = (row: Props) => result({ evidence: list(row), info: { type: 'object' } });
const feedbackOutput = result({
  id: string,
  project: string,
  kind: choice('observed', 'suggestion'),
  status: { const: 'unreviewed' },
  duplicate: boolean,
});
export const trialFeedbackOutput = result(
  { ...feedbackOutput.properties, trial: shape({ id: trialId, verdict: trialVerdict }, ['id', 'verdict']) },
  feedbackOutput.required,
);
export const outputSchemas: Record<string, Props> = {
  library_status: result({
    contract: result({
      id: { const: 'personal-library.tools' },
      version: { const: 1 },
      capabilities: list(string),
      limits: { type: 'object' },
    }),
    access: result({
      mode: choice('read-only', 'contribute'),
      ownerConfirmation: boolean,
      folder: boolean,
    }),
    sources: count,
    currentSources: count,
    approvedExperiences: count,
    currentExperiences: count,
    recheckExperiences: count,
  }),
  verify_sources: result({
    valid: boolean,
    checks: {
      ...list(
        result({
          index: count,
          valid: boolean,
          reason: choice('current', 'unavailable', 'changed', 'superseded', 'mismatch'),
        }),
      ),
      minItems: 1,
      maxItems: contractLimits.references,
    },
  }),
  list_sources: result({
    sources: list(result({ ...identity, document: page })),
    info: { type: 'object' },
  }),
  find_sources: evidence(cited),
  read_trial: shape(
    {
      id: trialId,
      status: { const: 'available' },
      receipt: verificationRef.properties.sourceVersion,
      approvedAt: { ...string, format: 'date-time' },
      expiresAt: { ...string, format: 'date-time' },
      lesson: shape({ title: string, when: string, action: string, result: string, exception: string }, [
        'title',
        'when',
        'action',
        'result',
        'exception',
      ]),
      refs: {
        ...list(shape({ role: choice(...roles), quote: string }, ['role', 'quote'])),
        minItems: 1,
        maxItems: contractLimits.feedbackReferences,
      },
    },
    ['id', 'status', 'receipt', 'approvedAt', 'expiresAt', 'lesson', 'refs'],
  ),
  read_source: evidence(cited),
  find_knowledge: evidence(decision),
  find_experience: evidence(
    result(
      {
        ...decision.properties,
        reviewVersion: verificationRef.properties.sourceVersion,
        approvedAt: { type: 'string', format: 'date-time' },
        pins: list(result({ ...feedbackRef.properties, label: string }, ['id', 'revision', 'part'])),
      },
      decision.required,
    ),
  ),
  feedback: feedbackOutput,
};

// Version the JSON contract independently of package and MCP releases.
// Derive advertised operations from this connection's tool set only.
export function describeTools(tools: { name: string }[]) {
  const names = new Set(tools.map((t) => t.name));
  const features: Record<string, string[]> = {
    'source.read.v1': ['read_source', 'find_sources', 'list_sources'],
    'source.changes.v1': ['document_info'],
    'source.verify.v1': ['verify_sources'],
    'knowledge.read.v1': ['find_knowledge'],
    'experience.read.v1': ['find_experience'],
    'experience.evidence.v1': ['find_experience', 'verify_sources', 'read_source'],
    'experience.trial.v1': ['read_trial'],
    'feedback.trial.v1': ['read_trial', 'feedback', 'handoff'],
    'search.current.v1': ['list_sources', 'find_sources', 'find_knowledge', 'find_experience'],
    'search.documents.v1': ['find_sources', 'find_experience'],
    'wiki.browse.v1': ['browse_topics'],
    'wiki.grouping.v1': ['prepare_draft', 'submit_draft'],
    'wiki.folders.v1': ['browse_topics'],
    'wiki.subjects.v1': ['browse_topics'],
    'source.selection.v1': ['list_sources', 'read_source', 'research_brief', 'verify_sources'],
    'project.handoff.v1': ['handoff'],
    'source.write.v1': ['ingest'],
    'source.conditional.v1': ['ingest', 'handoff'],
    'conversation.write.v1': ['ingest'],
    'project.sync.v1': ['sync_project'],
    'project.feedback.v1': ['feedback'],
    'feedback.verify.v1': ['feedback'],
    'draft.submit.v1': ['submit_draft'],
  };
  return {
    id: 'personal-library.tools',
    version: 1,
    capabilities: Object.keys(features).filter((key) => features[key].every((name) => names.has(name))),
    limits: { ...contractLimits },
  };
}
