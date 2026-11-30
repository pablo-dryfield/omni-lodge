import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sequelize } from 'sequelize';
import { up, down, verify } from '../src/migrations/202611300001-social-media-final-photos.ts';

test('final-photo migration preserves old assets, allows carousels and protects rollback and Drive identity', async () => {
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(process.env.DB_HOST), 'Use local PostgreSQL only');
  const database = new Sequelize(process.env.DB_NAME, process.env.DB_USER, process.env.DB_PASSWORD, {
    dialect: 'postgres', host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 5432), logging: false,
  });
  let transaction;
  try {
    transaction = await database.transaction();
    const query = (sql, options = {}) => database.query(sql, { ...options, transaction });
    const context = { sequelize: { query, transaction: async work => work(transaction) } };
    await query(`CREATE SCHEMA "social_photos_test_${process.pid}";
      SET LOCAL search_path = "social_photos_test_${process.pid}";
      CREATE TABLE social_media_content_assets (id serial PRIMARY KEY, content_id int, kind varchar(32), drive_file_id text,
        CONSTRAINT social_media_content_assets_kind_ck CHECK (kind IN ('final_video','raw_material','project_file')));
      CREATE UNIQUE INDEX social_media_content_assets_one_final_video_uq ON social_media_content_assets(content_id) WHERE kind='final_video';
      CREATE UNIQUE INDEX social_media_content_assets_drive_file_id_uq ON social_media_content_assets(drive_file_id);
      INSERT INTO social_media_content_assets (content_id,kind,drive_file_id) VALUES (1,'final_video','video-1');`);
    assert.equal((await verify({ context })).ok, false);
    await up({ context }); await up({ context });
    assert.equal((await verify({ context })).ok, true);
    await query(`INSERT INTO social_media_content_assets (content_id,kind,drive_file_id)
      VALUES (1,'final_image','photo-1'),(1,'final_image','photo-2'),(1,'final_video','video-2');`);
    assert.equal((await query('SELECT * FROM social_media_content_assets'))[0].length, 4);
    const rejectSql = async (sql, pattern) => {
      await query('SAVEPOINT rejected_operation');
      await assert.rejects(query(sql), error => pattern.test(error.original?.constraint ?? error.message));
      await query('ROLLBACK TO SAVEPOINT rejected_operation');
    };
    await rejectSql(`INSERT INTO social_media_content_assets (content_id,kind,drive_file_id) VALUES (2,'final_image','photo-1')`, /drive_file_id_uq/);
    await rejectSql(`INSERT INTO social_media_content_assets (content_id,kind,drive_file_id) VALUES (1,'unknown','invalid')`, /kind_ck/);
    await query('SAVEPOINT rollback_guard');
    await assert.rejects(down({ context }), /Cannot roll back final photos/);
    await query('ROLLBACK TO SAVEPOINT rollback_guard');
    assert.equal((await query('SELECT * FROM social_media_content_assets'))[0].length, 4);
    await query(`DELETE FROM social_media_content_assets WHERE kind='final_image' OR drive_file_id='video-2'`);
    await down({ context });
    await rejectSql(`INSERT INTO social_media_content_assets (content_id,kind,drive_file_id) VALUES (1,'final_video','video-3')`, /one_final_video_uq/);
    await rejectSql(`INSERT INTO social_media_content_assets (content_id,kind,drive_file_id) VALUES (1,'final_image','photo-3')`, /kind_ck/);
    assert.equal((await query('SELECT drive_file_id FROM social_media_content_assets'))[0][0].drive_file_id, 'video-1');
  } finally {
    await transaction?.rollback();
    await database.close();
  }
});
