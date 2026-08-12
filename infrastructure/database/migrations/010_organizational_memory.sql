CREATE TYPE decision_relationship_type AS ENUM ('supersedes','contradicts','relates_to','depends_on');

CREATE TABLE projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK(char_length(name) BETWEEN 2 AND 120), description TEXT NOT NULL DEFAULT '',
  owner_user_id UUID REFERENCES users(id) ON DELETE SET NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(organization_id,name)
);
CREATE TABLE meeting_projects (
  meeting_id UUID NOT NULL REFERENCES meetings(id) ON DELETE CASCADE, project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  PRIMARY KEY(meeting_id,project_id)
);
CREATE TABLE decision_relationships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), source_decision_id UUID NOT NULL REFERENCES meeting_outcomes(id) ON DELETE CASCADE,
  target_decision_id UUID NOT NULL REFERENCES meeting_outcomes(id) ON DELETE CASCADE, relationship decision_relationship_type NOT NULL,
  explanation TEXT NOT NULL DEFAULT '', created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK(source_decision_id<>target_decision_id), UNIQUE(source_decision_id,target_decision_id,relationship)
);
CREATE TABLE organization_memory_queries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(), organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE, question TEXT NOT NULL, answer TEXT,
  evidence_ids UUID[] NOT NULL DEFAULT '{}', model TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX transcript_search_idx ON transcript_segments USING GIN(to_tsvector('english',text));
CREATE INDEX outcome_search_idx ON meeting_outcomes USING GIN(to_tsvector('english',title||' '||details));
CREATE INDEX meeting_search_idx ON meetings USING GIN(to_tsvector('english',title||' '||description||' '||agenda));

INSERT INTO projects(organization_id,name,description)
SELECT id,'General','Meetings not yet assigned to a dedicated project.' FROM organizations ON CONFLICT DO NOTHING;
INSERT INTO meeting_projects(meeting_id,project_id)
SELECT m.id,p.id FROM meetings m JOIN projects p ON p.organization_id=m.organization_id AND p.name='General' ON CONFLICT DO NOTHING;
