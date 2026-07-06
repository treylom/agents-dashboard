const express = require('express');
const request = require('supertest');
const { expect } = require('chai');
const path = require('path');
const { teamsRouter } = require('../api/teams');

describe('/api/teams routes', () => {
  const fixtureRoot = path.join(__dirname, 'fixtures', 'runtime');
  const app = express();
  app.use('/api/teams', teamsRouter({ runtimeRoot: fixtureRoot }));

  it('GET /api/teams/active returns list', async () => {
    const res = await request(app).get('/api/teams/active').expect(200);
    expect(res.body).to.have.property('active').that.is.an('array');
    expect(res.body).to.have.property('recent').that.is.an('array');
    expect(res.body.active[0].team_id).to.equal('test.fixture.1');
  });

  it('GET /api/teams/:id returns team', async () => {
    const res = await request(app).get('/api/teams/test.fixture.1').expect(200);
    expect(res.body.team_id).to.equal('test.fixture.1');
    expect(res.body.nodes).to.have.lengthOf(1);
  });

  it('GET /api/teams/:id returns 404 for missing team', async () => {
    const res = await request(app).get('/api/teams/nonexistent.team').expect(404);
    expect(res.body.error).to.include('not found');
  });

  it('GET /api/teams/:id/workers/:role returns worker', async () => {
    const res = await request(app).get('/api/teams/test.fixture.1/workers/lead').expect(200);
    expect(res.body.role).to.equal('lead');
    expect(res.body.status).to.equal('running');
  });

  it('GET /api/teams/:id/workers/:role/logs returns logs', async () => {
    const res = await request(app).get('/api/teams/test.fixture.1/workers/lead/logs?tail=5').expect(200);
    expect(res.body.lines).to.be.an('array').with.lengthOf(2);
  });

  it('GET /api/teams/:id/workers/:role/files returns empty (no fixture)', async () => {
    const res = await request(app).get('/api/teams/test.fixture.1/workers/lead/files').expect(200);
    expect(res.body.files).to.be.an('array');
  });

  it('rejects invalid team_id', async () => {
    const res = await request(app).get('/api/teams/..%2Fetc').expect(400);
    expect(res.body.error).to.include('invalid');
  });

  it('rejects invalid role', async () => {
    const res = await request(app).get('/api/teams/test.fixture.1/workers/..%2Fsecret/logs').expect(400);
    expect(res.body.error).to.include('invalid');
  });

  it('POST /:teamId/focus returns 501', async () => {
    const res = await request(app).post('/api/teams/test.fixture.1/focus').expect(501);
    expect(res.body.error).to.include('v2');
  });
});
