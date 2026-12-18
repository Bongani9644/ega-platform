import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Actor, createHarness, type Harness } from './helpers';

describe('members and invitations', () => {
  let h: Harness;
  let owner: Actor;
  let orgId: string;
  beforeAll(async () => {
    h = await createHarness();
    owner = Actor.of(h, 'Team Owner');
    orgId = await owner.register('smme', 'Team Business (Pty) Ltd');
  });
  afterAll(() => h?.close());

  it('invites by email and lets only that email accept', async () => {
    const invite = await owner.post('/v1/organisations/current/invitations', { email: 'Team.Member@Example.test', roleKey: 'smme.member' }, orgId);
    expect(invite.status).toBe(201);
    const { rows: queued } = await h.db.query<{ to_email: string; body_text: string }>(`select to_email, body_text from notify.email_outbox where kind = 'invitation' order by created_at desc limit 1`);
    expect(queued[0].to_email).toBe('team.member@example.test');
    expect(queued[0].body_text).toContain(`{{APP_URL}}/invitations/accept?token=${invite.body.devToken}`);

    const wrong = await Actor.of(h, 'Wrong Person').post('/v1/invitations/accept', { token: invite.body.devToken });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.code).toBe('invitation_email_mismatch');

    const member = Actor.of(h, 'Team Member');
    const ok = await member.post('/v1/invitations/accept', { token: invite.body.devToken });
    expect(ok.status).toBe(200);
    expect(ok.body.organisationId).toBe(orgId);

    const reused = await member.post('/v1/invitations/accept', { token: invite.body.devToken });
    expect(reused.body.error.code).toBe('invitation_invalid');

    const list = await owner.get('/v1/organisations/current/members', orgId);
    expect(list.body.members.map((m: { roleKey: string }) => m.roleKey).sort()).toEqual(['smme.member', 'smme.owner']);
  });

  it('refuses roles from another kind of organisation', async () => {
    const res = await owner.post('/v1/organisations/current/invitations', { email: 'x@example.test', roleKey: 'corporate.admin' }, orgId);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid_role');
  });

  it('only lets members with the right permission manage the team', async () => {
    const member = Actor.of(h, 'Team Member');
    const res = await member.post('/v1/organisations/current/invitations', { email: 'y@example.test', roleKey: 'smme.member' }, orgId);
    expect(res.status).toBe(403);
    expect(res.body.error.details.missing).toBe('org.members.manage');
  });

  it('never leaves an organisation without someone who can manage it', async () => {
    const list = await owner.get('/v1/organisations/current/members', orgId);
    const ownerRow = list.body.members.find((m: { roleKey: string }) => m.roleKey === 'smme.owner');
    const demote = await owner.patch(`/v1/organisations/current/members/${ownerRow.id}`, { roleKey: 'smme.member' }, orgId);
    expect(demote.status).toBe(409);
    expect(demote.body.error.code).toBe('last_manager');
    const remove = await owner.delete(`/v1/organisations/current/members/${ownerRow.id}`, orgId);
    expect(remove.status).toBe(409);
  });

  it('changes and removes members, with an audit trail', async () => {
    const list = await owner.get('/v1/organisations/current/members', orgId);
    const memberRow = list.body.members.find((m: { roleKey: string }) => m.roleKey === 'smme.member');
    expect((await owner.patch(`/v1/organisations/current/members/${memberRow.id}`, { roleKey: 'smme.readonly' }, orgId)).status).toBe(200);
    expect((await owner.delete(`/v1/organisations/current/members/${memberRow.id}`, orgId)).status).toBe(204);
    const afterRemoval = await Actor.of(h, 'Team Member').get('/v1/organisations/current', orgId);
    expect(afterRemoval.status).toBe(403);
    const audit = await owner.get('/v1/audit-events', orgId);
    const actions = audit.body.map((e: { action: string }) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['member.invited', 'member.joined', 'member.role_changed', 'member.removed']));
  });
});
