# Quantum Room Web

The first working slice is a two-person live video meeting prototype built with
Next.js, TypeScript, and LiveKit.

## What Works

- Persistent user accounts and database-backed sessions
- Organizations and memberships
- Authenticated organizational-intelligence dashboard
- Upcoming-meeting context and chief-of-staff briefing
- Representative actions, decisions, risks, and execution health
- Protected meeting-room access
- Camera and microphone device check
- Two or more participants in the same live room
- Video and audio
- Screen sharing
- Mute, camera, device, and leave controls
- Responsive Quantum Room interface
- Short-lived LiveKit participant tokens
- Intelligence-first meeting-room layout with transcript and outcome panels
- Persistent meetings, invitations, consent, attendance, and audit events
- Near-live, speaker-attributed transcript capture and persistence

Dashboard intelligence and meeting outcomes currently use representative
prototype data. Live transcript segments are real when `OPENAI_API_KEY` is
configured; decision and action extraction remains the next delivery slice.

## Run Locally

### 1. Start PostgreSQL

Start Docker Desktop, then run:

```bash
cd ../infrastructure/local
docker compose up -d
cd ../../frontend
npm run db:migrate
```

The development database uses port `55432` to avoid conflicts with other local
PostgreSQL installations.

### 2. Configure LiveKit

Create a LiveKit Cloud project or run a local LiveKit server. Copy `.env.example`
to `.env.local` and add:

```text
LIVEKIT_URL=wss://your-project.livekit.cloud
LIVEKIT_API_KEY=your-api-key
LIVEKIT_API_SECRET=your-api-secret
SESSION_SECRET=a-long-random-development-secret
DATABASE_URL=postgres://quantum:quantum@127.0.0.1:55432/quantum_room
OPENAI_API_KEY=your-openai-api-key
OPENAI_TRANSCRIPTION_MODEL=gpt-4o-transcribe
```

Never expose the API secret in browser code or commit `.env.local`.

### 3. Start the Application

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

### 4. Test a Persistent Meeting

1. Create a workspace and administrator account.
2. Open **People**, add a second organization member, and securely share the
   temporary password.
3. Create a meeting and invite the second member's email.
4. Open `http://localhost:3000` in a private window or another browser.
5. Sign in as the invited user and open the meeting.
6. Both users confirm consent and join the unique room.

Camera and microphone access require browser permission. Use headphones when
testing two participants on one computer to avoid audio feedback.

## Quality Checks

```bash
npm run typecheck
npm run lint
npm run build
```

## Application Areas

User-facing application areas live under `app/`:

- Home
- Meetings
- Tasks
- Decisions
- Memory
- Projects
- Customers
- Risks
- AI assistant
- Analytics
- Integrations
- Settings

Shared UI, feature modules, services, hooks, styles, and types have dedicated directories.
