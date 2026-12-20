import { AllowNull, Column, DataType, Model, PrimaryKey, Table } from 'sequelize-typescript';

@Table({ tableName: 'competitor_review_snapshots', timestamps: false })
export default class CompetitorReviewSnapshot extends Model {
  @PrimaryKey @Column({ field: 'source_key', type: DataType.STRING(64) }) declare sourceKey: string;
  @PrimaryKey @Column({ field: 'snapshot_date', type: DataType.DATEONLY }) declare snapshotDate: string;
  @AllowNull(false) @Column({ field: 'competitor_id', type: DataType.STRING(64) }) declare competitorId: string;
  @AllowNull(false) @Column({ field: 'platform_id', type: DataType.INTEGER }) declare platformId: number;
  @AllowNull(false) @Column({ field: 'listing_url', type: DataType.TEXT }) declare listingUrl: string;
  @AllowNull(false) @Column({ field: 'review_count', type: DataType.INTEGER }) declare reviewCount: number;
  @AllowNull(true) @Column({ type: DataType.DECIMAL(7, 4) }) declare rating: string | null;
  @AllowNull(false) @Column({ field: 'rating_max', type: DataType.DECIMAL(7, 4) }) declare ratingMax: string;
  @AllowNull(false) @Column(DataType.STRING(24)) declare method: string;
  @AllowNull(false) @Column({ field: 'observed_at', type: DataType.DATE }) declare observedAt: Date;
}

@Table({ tableName: 'competitor_review_checks', timestamps: false })
export class CompetitorReviewCheck extends Model {
  @PrimaryKey @Column({ field: 'source_key', type: DataType.STRING(64) }) declare sourceKey: string;
  @AllowNull(false) @Column({ field: 'checked_at', type: DataType.DATE }) declare checkedAt: Date;
  @AllowNull(false) @Column(DataType.STRING(16)) declare status: string;
  @AllowNull(false) @Column({ field: 'slot_key', type: DataType.STRING(64) }) declare slotKey: string;
  @AllowNull(true) @Column(DataType.STRING(400)) declare error: string | null;
}
