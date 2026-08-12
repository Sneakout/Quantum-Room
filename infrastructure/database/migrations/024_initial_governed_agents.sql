CREATE TABLE agent_artifacts (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,run_id UUID NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,step_id UUID REFERENCES agent_execution_steps(id) ON DELETE SET NULL,
 meeting_id UUID REFERENCES meetings(id) ON DELETE CASCADE,artifact_type TEXT NOT NULL CHECK(artifact_type IN ('meeting_briefing','closing_report','followup_digest','execution_proposal','research_answer')),
 title TEXT NOT NULL,content JSONB NOT NULL,evidence_count INTEGER NOT NULL DEFAULT 0,authority_status TEXT NOT NULL DEFAULT 'not_required' CHECK(authority_status IN ('authorized','not_required','review_required','denied')),
 status TEXT NOT NULL DEFAULT 'published' CHECK(status IN ('draft','published','superseded')),created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),UNIQUE(run_id,artifact_type)
);
CREATE INDEX agent_artifacts_org_idx ON agent_artifacts(organization_id,artifact_type,created_at DESC);

UPDATE agent_definitions SET name='Jira / Linear execution agent',description='Creates governed Jira or Linear work items from confirmed, authority-valid meeting actions.',purpose='Execute confirmed meeting commitments in connected work systems only after evidence, authority, permission, and human approval are proven.',version=2,updated_at=now() WHERE key='execution_coordinator';
UPDATE agent_definitions SET version=2,updated_at=now() WHERE key IN ('meeting_preparation','meeting_closing','action_follow_through','organizational_research');

INSERT INTO agent_tools(key,name,description,risk_level,handler_key,requires_approval,reversibility) VALUES
('meeting.authority.read','Read meeting authority','Reads existing authority evaluations and their policy-backed reasoning.','read','meeting_authority_read',false,'not_applicable'),
('meeting.unresolved.read','Read unresolved meeting work','Finds unresolved topics and questions supported by meeting evidence.','read','meeting_unresolved_read',false,'not_applicable'),
('memory.research.search','Research authorized memory','Searches authorized decisions, actions, and transcript evidence.','read','memory_research_search',false,'not_applicable'),
('briefing.publish','Publish meeting briefing','Publishes an evidence-linked preparation briefing inside Quantum Room.','draft','briefing_publish',false,'reversible'),
('closing.publish','Publish closing report','Publishes a governed closing report with decisions, actions, and unresolved work.','draft','closing_publish',false,'reversible'),
('followup.publish','Publish action follow-through','Publishes an owner-aware follow-through digest without sending it externally.','draft','followup_publish',false,'reversible'),
('research.publish','Publish research answer','Publishes an evidence-linked answer scoped to authorized organizational memory.','draft','research_publish',false,'reversible'),
('integration.execution.create','Create Jira or Linear work items','Creates external work items only for confirmed actions with acceptable authority and explicit human approval.','sensitive','integration_execution_create',true,'irreversible') ON CONFLICT(key) DO NOTHING;

INSERT INTO agent_definition_tools(agent_definition_id,tool_id,default_allowed,required)
SELECT a.id,t.id,true,t.key IN ('briefing.publish','closing.publish','followup.publish','research.publish','integration.execution.create') FROM agent_definitions a JOIN agent_tools t ON
(a.key='meeting_preparation' AND t.key IN ('meeting.authority.read','briefing.publish')) OR
(a.key='meeting_closing' AND t.key IN ('meeting.authority.read','meeting.unresolved.read','closing.publish')) OR
(a.key='action_follow_through' AND t.key IN ('meeting.authority.read','followup.publish')) OR
(a.key='organizational_research' AND t.key IN ('memory.research.search','research.publish')) OR
(a.key='execution_coordinator' AND t.key IN ('meeting.authority.read','integration.execution.create')) ON CONFLICT DO NOTHING;

INSERT INTO organization_agent_tool_permissions(config_id,tool_id,allowed)
SELECT c.id,dt.tool_id,dt.default_allowed FROM organization_agent_configs c JOIN agent_definition_tools dt ON dt.agent_definition_id=c.agent_definition_id ON CONFLICT DO NOTHING;

UPDATE agent_tools SET requires_approval=false WHERE key='integration.execution.propose';
