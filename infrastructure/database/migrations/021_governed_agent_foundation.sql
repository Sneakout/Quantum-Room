CREATE TABLE agent_definitions (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),key TEXT NOT NULL UNIQUE CHECK(key~'^[a-z][a-z0-9_]{2,49}$'),name TEXT NOT NULL,description TEXT NOT NULL,
 purpose TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','deprecated','disabled')),
 default_max_attempts INTEGER NOT NULL DEFAULT 3 CHECK(default_max_attempts BETWEEN 1 AND 10),default_timeout_seconds INTEGER NOT NULL DEFAULT 120 CHECK(default_timeout_seconds BETWEEN 5 AND 900),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE agent_tools (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),key TEXT NOT NULL UNIQUE,name TEXT NOT NULL,description TEXT NOT NULL,
 risk_level TEXT NOT NULL CHECK(risk_level IN ('read','draft','write','sensitive')),handler_key TEXT NOT NULL UNIQUE,input_schema JSONB NOT NULL DEFAULT '{}',output_schema JSONB NOT NULL DEFAULT '{}',
 enabled BOOLEAN NOT NULL DEFAULT true,requires_approval BOOLEAN NOT NULL DEFAULT false,created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE agent_definition_tools (
 agent_definition_id UUID NOT NULL REFERENCES agent_definitions(id) ON DELETE CASCADE,tool_id UUID NOT NULL REFERENCES agent_tools(id) ON DELETE CASCADE,
 default_allowed BOOLEAN NOT NULL DEFAULT false,required BOOLEAN NOT NULL DEFAULT false,PRIMARY KEY(agent_definition_id,tool_id)
);
CREATE TABLE organization_agent_configs (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,agent_definition_id UUID NOT NULL REFERENCES agent_definitions(id) ON DELETE CASCADE,
 enabled BOOLEAN NOT NULL DEFAULT false,display_name TEXT,settings JSONB NOT NULL DEFAULT '{}',max_attempts INTEGER NOT NULL DEFAULT 3 CHECK(max_attempts BETWEEN 1 AND 10),timeout_seconds INTEGER NOT NULL DEFAULT 120 CHECK(timeout_seconds BETWEEN 5 AND 900),
 concurrency_limit INTEGER NOT NULL DEFAULT 1 CHECK(concurrency_limit BETWEEN 1 AND 20),updated_by UUID REFERENCES users(id) ON DELETE SET NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(organization_id,agent_definition_id)
);
CREATE TABLE organization_agent_tool_permissions (
 config_id UUID NOT NULL REFERENCES organization_agent_configs(id) ON DELETE CASCADE,tool_id UUID NOT NULL REFERENCES agent_tools(id) ON DELETE CASCADE,
 allowed BOOLEAN NOT NULL DEFAULT false,constraints JSONB NOT NULL DEFAULT '{}',updated_by UUID REFERENCES users(id) ON DELETE SET NULL,updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),PRIMARY KEY(config_id,tool_id)
);
CREATE TABLE agent_triggers (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),config_id UUID NOT NULL REFERENCES organization_agent_configs(id) ON DELETE CASCADE,
 trigger_type TEXT NOT NULL CHECK(trigger_type IN ('event','schedule','manual')),event_key TEXT,schedule_minutes INTEGER CHECK(schedule_minutes BETWEEN 5 AND 10080),
 conditions JSONB NOT NULL DEFAULT '{}',enabled BOOLEAN NOT NULL DEFAULT true,last_fired_at TIMESTAMPTZ,next_fire_at TIMESTAMPTZ,created_by UUID REFERENCES users(id) ON DELETE SET NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK((trigger_type='event' AND event_key IS NOT NULL) OR (trigger_type='schedule' AND schedule_minutes IS NOT NULL) OR trigger_type='manual')
);
CREATE TABLE agent_runs (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,config_id UUID NOT NULL REFERENCES organization_agent_configs(id) ON DELETE CASCADE,trigger_id UUID REFERENCES agent_triggers(id) ON DELETE SET NULL,
 requested_by UUID REFERENCES users(id) ON DELETE SET NULL,trigger_type TEXT NOT NULL,trigger_key TEXT,input JSONB NOT NULL DEFAULT '{}',context_manifest JSONB NOT NULL DEFAULT '{}',
 status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','planning','ready','running','retry_wait','completed','failed','cancelled','approval_required')),
 idempotency_key TEXT NOT NULL,attempt INTEGER NOT NULL DEFAULT 0,max_attempts INTEGER NOT NULL,available_at TIMESTAMPTZ NOT NULL DEFAULT now(),started_at TIMESTAMPTZ,completed_at TIMESTAMPTZ,last_error TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(organization_id,idempotency_key)
);
CREATE INDEX agent_runs_ready_idx ON agent_runs(status,available_at,created_at);
CREATE TABLE agent_plans (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),run_id UUID NOT NULL UNIQUE REFERENCES agent_runs(id) ON DELETE CASCADE,goal TEXT NOT NULL,summary TEXT NOT NULL DEFAULT '',
 plan_version INTEGER NOT NULL DEFAULT 1,status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','ready','executing','completed','failed','cancelled')),created_at TIMESTAMPTZ NOT NULL DEFAULT now(),finalized_at TIMESTAMPTZ
);
CREATE TABLE agent_execution_steps (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),plan_id UUID NOT NULL REFERENCES agent_plans(id) ON DELETE CASCADE,step_order INTEGER NOT NULL,tool_id UUID NOT NULL REFERENCES agent_tools(id) ON DELETE RESTRICT,
 title TEXT NOT NULL,input JSONB NOT NULL DEFAULT '{}',output JSONB,error TEXT,status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','running','completed','failed','skipped','approval_required')),
 attempt INTEGER NOT NULL DEFAULT 0,max_attempts INTEGER NOT NULL DEFAULT 3,available_at TIMESTAMPTZ NOT NULL DEFAULT now(),started_at TIMESTAMPTZ,completed_at TIMESTAMPTZ,idempotency_key TEXT NOT NULL,
 UNIQUE(plan_id,step_order),UNIQUE(idempotency_key)
);
CREATE TABLE agent_run_events (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),run_id UUID NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,step_id UUID REFERENCES agent_execution_steps(id) ON DELETE CASCADE,
 event_type TEXT NOT NULL,severity TEXT NOT NULL DEFAULT 'info' CHECK(severity IN ('info','warning','error')),details JSONB NOT NULL DEFAULT '{}',created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO agent_definitions(key,name,description,purpose) VALUES
('meeting_preparation','Meeting preparation agent','Builds a concise evidence-linked briefing before a meeting.','Prepare participants with relevant commitments, decisions, and risks.'),
('meeting_closing','Meeting closing agent','Checks confirmed outcomes and unresolved work after a meeting.','Make the meeting record complete and accountable.'),
('action_follow_through','Action follow-through agent','Finds overdue commitments and drafts accountable follow-up.','Keep commitments visible until resolved.'),
('organizational_research','Organizational research agent','Searches authorized organizational memory with evidence.','Answer organizational questions without exceeding access.'),
('execution_coordinator','Execution coordinator','Prepares structured external execution proposals.','Translate confirmed outcomes into tool-ready drafts; external writes require later approval.') ON CONFLICT DO NOTHING;
INSERT INTO agent_tools(key,name,description,risk_level,handler_key,requires_approval) VALUES
('meeting.context.read','Read meeting context','Reads metadata and authorized participants for one meeting.','read','meeting_context_read',false),
('meeting.outcomes.read','Read meeting outcomes','Reads evidence-linked outcomes for one authorized meeting.','read','meeting_outcomes_read',false),
('actions.open.list','List open actions','Reads open commitments visible to the organization agent.','read','actions_open_list',false),
('memory.decisions.search','Search decision memory','Searches confirmed decision titles and evidence.','read','memory_decisions_search',false),
('followup.draft','Draft follow-up','Creates a non-sending follow-up draft in the run output.','draft','followup_draft',false),
('integration.execution.propose','Propose external execution','Creates a proposal only; no external write is performed.','draft','integration_execution_propose',true) ON CONFLICT DO NOTHING;
INSERT INTO agent_definition_tools(agent_definition_id,tool_id,default_allowed,required)
SELECT a.id,t.id,true,t.key IN ('meeting.context.read') FROM agent_definitions a JOIN agent_tools t ON
(a.key='meeting_preparation' AND t.key IN ('meeting.context.read','actions.open.list','memory.decisions.search')) OR
(a.key='meeting_closing' AND t.key IN ('meeting.context.read','meeting.outcomes.read','followup.draft')) OR
(a.key='action_follow_through' AND t.key IN ('actions.open.list','followup.draft')) OR
(a.key='organizational_research' AND t.key IN ('memory.decisions.search')) OR
(a.key='execution_coordinator' AND t.key IN ('meeting.outcomes.read','integration.execution.propose')) ON CONFLICT DO NOTHING;

INSERT INTO organization_agent_configs(organization_id,agent_definition_id,max_attempts,timeout_seconds)
SELECT o.id,a.id,a.default_max_attempts,a.default_timeout_seconds FROM organizations o CROSS JOIN agent_definitions a ON CONFLICT DO NOTHING;
INSERT INTO organization_agent_tool_permissions(config_id,tool_id,allowed)
SELECT c.id,dt.tool_id,dt.default_allowed FROM organization_agent_configs c JOIN agent_definition_tools dt ON dt.agent_definition_id=c.agent_definition_id ON CONFLICT DO NOTHING;
INSERT INTO agent_triggers(config_id,trigger_type,event_key,enabled)
SELECT c.id,'event',CASE a.key WHEN 'meeting_preparation' THEN 'meeting.starting_soon' WHEN 'meeting_closing' THEN 'meeting.record.generated' WHEN 'action_follow_through' THEN 'actions.overdue.detected' WHEN 'execution_coordinator' THEN 'meeting.record.confirmed' ELSE 'research.manual' END,false
FROM organization_agent_configs c JOIN agent_definitions a ON a.id=c.agent_definition_id ON CONFLICT DO NOTHING;
