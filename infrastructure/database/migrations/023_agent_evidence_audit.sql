CREATE TABLE agent_authority_evaluations (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,run_id UUID NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,step_id UUID REFERENCES agent_execution_steps(id) ON DELETE CASCADE,
 status TEXT NOT NULL CHECK(status IN ('authorized','not_required','review_required','denied')),authority_type TEXT NOT NULL DEFAULT 'agent_action',subject_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
 matched_policy_id UUID REFERENCES organization_authority_policies(id) ON DELETE SET NULL,reason TEXT NOT NULL,evaluation_context JSONB NOT NULL DEFAULT '{}',evaluated_at TIMESTAMPTZ NOT NULL DEFAULT now(),UNIQUE(step_id)
);
CREATE TABLE agent_evidence_items (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,run_id UUID NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,step_id UUID REFERENCES agent_execution_steps(id) ON DELETE CASCADE,
 evidence_type TEXT NOT NULL CHECK(evidence_type IN ('meeting','transcript','outcome','decision','action','organization_graph','authority_policy','tool_result','user_input')),
 source_entity_type TEXT NOT NULL,source_entity_id TEXT,label TEXT NOT NULL,explanation TEXT NOT NULL,source_url TEXT,data JSONB NOT NULL DEFAULT '{}',created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(step_id,evidence_type,source_entity_type,source_entity_id)
);
CREATE TABLE agent_tool_audit_records (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,run_id UUID NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,step_id UUID NOT NULL REFERENCES agent_execution_steps(id) ON DELETE CASCADE,
 tool_id UUID NOT NULL REFERENCES agent_tools(id) ON DELETE RESTRICT,actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,approving_user_id UUID REFERENCES users(id) ON DELETE SET NULL,authority_evaluation_id UUID REFERENCES agent_authority_evaluations(id) ON DELETE SET NULL,
 context_manifest JSONB NOT NULL DEFAULT '{}',sanitized_input JSONB NOT NULL DEFAULT '{}',sanitized_output JSONB,error TEXT,started_at TIMESTAMPTZ NOT NULL DEFAULT now(),completed_at TIMESTAMPTZ,
 UNIQUE(step_id,started_at)
);
CREATE TABLE agent_external_objects (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,run_id UUID NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,step_id UUID REFERENCES agent_execution_steps(id) ON DELETE SET NULL,
 provider TEXT NOT NULL,object_type TEXT NOT NULL,external_id TEXT,display_name TEXT NOT NULL,external_url TEXT,relationship TEXT NOT NULL DEFAULT 'proposed',metadata JSONB NOT NULL DEFAULT '{}',created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(organization_id,provider,object_type,external_id)
);
CREATE TABLE agent_activity_events (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,run_id UUID REFERENCES agent_runs(id) ON DELETE CASCADE,step_id UUID REFERENCES agent_execution_steps(id) ON DELETE CASCADE,
 actor_type TEXT NOT NULL CHECK(actor_type IN ('user','agent','system','approver')),actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,event_type TEXT NOT NULL,summary TEXT NOT NULL,details JSONB NOT NULL DEFAULT '{}',created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX agent_activity_timeline_idx ON agent_activity_events(organization_id,run_id,created_at,id);
CREATE INDEX agent_evidence_run_idx ON agent_evidence_items(run_id,step_id);
CREATE INDEX agent_tool_audit_run_idx ON agent_tool_audit_records(run_id,step_id,started_at);

INSERT INTO agent_activity_events(organization_id,run_id,actor_type,actor_user_id,event_type,summary,details,created_at)
SELECT organization_id,id,CASE WHEN requested_by IS NULL THEN 'system' ELSE 'user' END,requested_by,'run.created','Agent run created',jsonb_build_object('triggerType',trigger_type,'triggerKey',trigger_key),created_at FROM agent_runs;
