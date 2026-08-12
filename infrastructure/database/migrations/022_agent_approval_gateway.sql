ALTER TABLE agent_tools ADD COLUMN reversibility TEXT NOT NULL DEFAULT 'not_applicable' CHECK(reversibility IN ('reversible','irreversible','not_applicable'));
ALTER TABLE agent_tools ADD COLUMN compensation_handler_key TEXT;

CREATE TABLE organization_agent_controls (
 organization_id UUID PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,emergency_stopped BOOLEAN NOT NULL DEFAULT false,
 stopped_at TIMESTAMPTZ,stopped_by UUID REFERENCES users(id) ON DELETE SET NULL,stop_reason TEXT,restored_at TIMESTAMPTZ,restored_by UUID REFERENCES users(id) ON DELETE SET NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO organization_agent_controls(organization_id) SELECT id FROM organizations ON CONFLICT DO NOTHING;

CREATE TABLE agent_approval_policies (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,name TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',
 agent_definition_id UUID REFERENCES agent_definitions(id) ON DELETE CASCADE,tool_id UUID REFERENCES agent_tools(id) ON DELETE CASCADE,
 risk_level TEXT CHECK(risk_level IN ('read','draft','write','sensitive')),reversibility TEXT CHECK(reversibility IN ('reversible','irreversible','not_applicable')),
 decision TEXT NOT NULL CHECK(decision IN ('require_human','auto_approve','deny')),approver_roles TEXT[] NOT NULL DEFAULT ARRAY['owner','admin'],
 approval_ttl_minutes INTEGER NOT NULL DEFAULT 1440 CHECK(approval_ttl_minutes BETWEEN 5 AND 10080),priority INTEGER NOT NULL DEFAULT 100,active BOOLEAN NOT NULL DEFAULT true,
 created_by UUID REFERENCES users(id) ON DELETE SET NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),UNIQUE(organization_id,name)
);

CREATE TABLE agent_approval_requests (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,run_id UUID NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
 step_id UUID NOT NULL REFERENCES agent_execution_steps(id) ON DELETE CASCADE,policy_id UUID REFERENCES agent_approval_policies(id) ON DELETE SET NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','revised','expired','cancelled','auto_approved','denied_by_policy')),
 risk_level TEXT NOT NULL CHECK(risk_level IN ('read','draft','write','sensitive')),reversibility TEXT NOT NULL CHECK(reversibility IN ('reversible','irreversible','not_applicable')),
 title TEXT NOT NULL,summary TEXT NOT NULL,input_snapshot JSONB NOT NULL,context_snapshot JSONB NOT NULL DEFAULT '{}',requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),expires_at TIMESTAMPTZ NOT NULL,
 decided_by UUID REFERENCES users(id) ON DELETE SET NULL,decided_at TIMESTAMPTZ,decision_reason TEXT,previous_request_id UUID REFERENCES agent_approval_requests(id) ON DELETE SET NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX agent_approval_one_pending_step ON agent_approval_requests(step_id) WHERE status='pending';
CREATE INDEX agent_approval_inbox_idx ON agent_approval_requests(organization_id,status,expires_at,created_at);

CREATE TABLE agent_approval_revisions (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),request_id UUID NOT NULL REFERENCES agent_approval_requests(id) ON DELETE CASCADE,step_id UUID NOT NULL REFERENCES agent_execution_steps(id) ON DELETE CASCADE,
 revised_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,before_input JSONB NOT NULL,after_input JSONB NOT NULL,instructions TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE agent_approval_events (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,request_id UUID REFERENCES agent_approval_requests(id) ON DELETE CASCADE,
 run_id UUID REFERENCES agent_runs(id) ON DELETE CASCADE,actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,event_type TEXT NOT NULL,details JSONB NOT NULL DEFAULT '{}',created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

UPDATE agent_tools SET reversibility='not_applicable' WHERE risk_level IN ('read','draft');
UPDATE agent_tools SET reversibility='reversible' WHERE risk_level='write';
UPDATE agent_tools SET reversibility='irreversible' WHERE risk_level='sensitive';

INSERT INTO agent_approval_policies(organization_id,name,description,risk_level,decision,approver_roles,approval_ttl_minutes,priority)
SELECT id,'Sensitive actions require approval','Every sensitive agent action requires an owner or administrator.','sensitive','require_human',ARRAY['owner','admin'],60,10 FROM organizations ON CONFLICT DO NOTHING;
INSERT INTO agent_approval_policies(organization_id,name,description,risk_level,decision,approver_roles,approval_ttl_minutes,priority)
SELECT id,'Write actions require approval','External or organizational writes require human approval.','write','require_human',ARRAY['owner','admin'],240,20 FROM organizations ON CONFLICT DO NOTHING;
INSERT INTO agent_approval_policies(organization_id,name,description,risk_level,decision,approval_ttl_minutes,priority)
SELECT id,'Read and draft tools may continue','Read-only and non-sending draft tools may run automatically.','read','auto_approve',60,100 FROM organizations ON CONFLICT DO NOTHING;
INSERT INTO agent_approval_policies(organization_id,name,description,risk_level,decision,approval_ttl_minutes,priority)
SELECT id,'Draft tools may continue','Non-sending drafts may run automatically unless the tool explicitly requires a person.','draft','auto_approve',60,100 FROM organizations ON CONFLICT DO NOTHING;
