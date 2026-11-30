import type { QueryInterface } from 'sequelize';

type Params = { context: QueryInterface };

export async function up({ context }: Params): Promise<void> {
  await context.sequelize.transaction(async transaction => {
    await context.sequelize.query(`
      ALTER TABLE social_media_content_assets DROP CONSTRAINT social_media_content_assets_kind_ck;
      ALTER TABLE social_media_content_assets ADD CONSTRAINT social_media_content_assets_kind_ck
        CHECK (kind IN ('final_video', 'final_image', 'raw_material', 'project_file'));
      DROP INDEX IF EXISTS social_media_content_assets_one_final_video_uq;
    `, { transaction });
  });
}

export async function down({ context }: Params): Promise<void> {
  await context.sequelize.transaction(async transaction => {
    // Lock before the checks so a concurrent photo/video cannot invalidate rollback.
    await context.sequelize.query(`
      LOCK TABLE social_media_content_assets IN ACCESS EXCLUSIVE MODE;
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM social_media_content_assets WHERE kind = 'final_image')
          OR EXISTS (SELECT 1 FROM social_media_content_assets WHERE kind = 'final_video' GROUP BY content_id HAVING COUNT(*) > 1)
        THEN RAISE EXCEPTION 'Cannot roll back final photos while photo or multiple-video posts exist.';
        END IF;
      END $$;
      ALTER TABLE social_media_content_assets DROP CONSTRAINT social_media_content_assets_kind_ck;
      ALTER TABLE social_media_content_assets ADD CONSTRAINT social_media_content_assets_kind_ck
        CHECK (kind IN ('final_video', 'raw_material', 'project_file'));
      CREATE UNIQUE INDEX social_media_content_assets_one_final_video_uq
        ON social_media_content_assets (content_id) WHERE kind = 'final_video';
    `, { transaction });
  });
}

export async function verify({ context }: Params): Promise<{ ok: boolean; details: unknown }> {
  const [rows] = await context.sequelize.query(`SELECT
    EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'social_media_content_assets'::regclass
      AND conname = 'social_media_content_assets_kind_ck'
      AND pg_get_constraintdef(oid) LIKE '%''final_image''%') AS photos_allowed,
    to_regclass('social_media_content_assets_one_final_video_uq') IS NULL AS multiple_videos_allowed,
    EXISTS (SELECT 1 FROM pg_index WHERE indexrelid = to_regclass('social_media_content_assets_drive_file_id_uq')
      AND indisunique AND indisvalid) AS drive_identity_protected;`);
  const state = (rows as Array<{ photos_allowed: boolean; multiple_videos_allowed: boolean; drive_identity_protected: boolean }>)[0];
  return { ok: Boolean(state?.photos_allowed && state?.multiple_videos_allowed && state?.drive_identity_protected), details: state };
}
