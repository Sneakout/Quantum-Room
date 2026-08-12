CREATE TABLE organization_authority_policies (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 name TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',authority_type TEXT NOT NULL CHECK(authority_type IN ('decision','action_assignment','escalation')),
 effect TEXT NOT NULL CHECK(effect IN ('allow','deny','require_approval')),subject_type TEXT NOT NULL CHECK(subject_type IN ('application_role','meeting_role','user','unit_member','unit_lead','manager')),
 subject_value TEXT NOT NULL,scope_type TEXT NOT NULL DEFAULT 'organization' CHECK(scope_type IN ('organization','unit','meeting','project')),
 scope_id UUID,conditions JSONB NOT NULL DEFAULT '{}',priority INTEGER NOT NULL DEFAULT 100,active BOOLEAN NOT NULL DEFAULT true,
 created_by UUID REFERENCES users(id) ON DELETE SET NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(organization_id,name)
);
CREATE INDEX organization_authority_policies_eval_idx ON organization_authority_policies(organization_id,authority_type,active,priority);

CREATE TABLE meeting_authority_contexts (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 graph_as_of TIMESTAMPTZ NOT NULL,context_hash TEXT NOT NULL,context JSONB NOT NULL,created_by UUID REFERENCES users(id) ON DELETE SET NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(meeting_id,context_hash)
);

CREATE TABLE meeting_authority_evaluations (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 outcome_id UUID REFERENCES meeting_outcomes(id) ON DELETE CASCADE,live_item_id UUID REFERENCES live_intelligence_items(id) ON DELETE CASCADE,
 evaluation_type TEXT NOT NULL CHECK(evaluation_type IN ('decision','action_assignment')),status TEXT NOT NULL CHECK(status IN ('authorized','needs_approval','unauthorized','insufficient_context')),
 subject_user_id UUID REFERENCES users(id) ON DELETE SET NULL,target_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
 matched_policy_id UUID REFERENCES organization_authority_policies(id) ON DELETE SET NULL,reason TEXT NOT NULL,context_id UUID NOT NULL REFERENCES meeting_authority_contexts(id) ON DELETE RESTRICT,
 evaluated_at TIMESTAMPTZ NOT NULL DEFAULT now(),CHECK(outcome_id IS NOT NULL OR live_item_id IS NOT NULL)
);

CREATE TABLE meeting_authority_evidence (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),evaluation_id UUID NOT NULL REFERENCES meeting_authority_evaluations(id) ON DELETE CASCADE,
 evidence_type TEXT NOT NULL CHECK(evidence_type IN ('policy','organization_graph','meeting_role','transcript','provider_priority','missing_context')),
 source_entity_id UUID,label TEXT NOT NULL,explanation TEXT NOT NULL,data JSONB NOT NULL DEFAULT '{}',sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE meeting_escalation_recommendations (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 evaluation_id UUID NOT NULL REFERENCES meeting_authority_evaluations(id) ON DELETE CASCADE,recommended_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
 recommended_unit_id UUID REFERENCES organization_units(id) ON DELETE SET NULL,reason TEXT NOT NULL,path JSONB NOT NULL DEFAULT '[]',status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','accepted','dismissed')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),resolved_by UUID REFERENCES users(id) ON DELETE SET NULL,resolved_at TIMESTAMPTZ
);

INSERT INTO organization_authority_policies(organization_id,name,description,authority_type,effect,subject_type,subject_value,priority)
SELECT id,'Meeting host decisions','Meeting hosts may confirm decisions in meetings they host.','decision','allow','meeting_role','host',20 FROM organizations ON CONFLICT DO NOTHING;
INSERT INTO organization_authority_policies(organization_id,name,description,authority_type,effect,subject_type,subject_value,priority)
SELECT id,'Self-assigned actions','People may accept actions assigned to themselves.','action_assignment','allow','manager','self',20 FROM organizations ON CONFLICT DO NOTHING;
INSERT INTO organization_authority_policies(organization_id,name,description,authority_type,effect,subject_type,subject_value,priority)
SELECT id,'Manager assignment','Managers may assign actions to their direct reports.','action_assignment','allow','manager','direct_report',30 FROM organizations ON CONFLICT DO NOTHING;
