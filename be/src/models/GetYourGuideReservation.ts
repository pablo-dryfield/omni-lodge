import { AllowNull, AutoIncrement, Column, DataType, Model, PrimaryKey, Table } from 'sequelize-typescript';

/** Durable cart holds and booking versions. Cart holds never appear as paid bookings. */
@Table({ tableName: 'getyourguide_reservations', modelName: 'GetYourGuideReservation', timestamps: true, underscored: true })
export default class GetYourGuideReservation extends Model {
  @PrimaryKey @AutoIncrement @Column(DataType.BIGINT) declare id: number;
  @AllowNull(false) @Column(DataType.STRING(8)) declare mode: 'test' | 'prod';
  @AllowNull(false) @Column(DataType.STRING(192)) declare externalProductId: string;
  @AllowNull(false) @Column(DataType.INTEGER) declare productId: number;
  @AllowNull(false) @Column(DataType.STRING(192)) declare gygBookingReference: string;
  @AllowNull(false) @Column(DataType.STRING(25)) declare reservationReference: string;
  @AllowNull(true) @Column(DataType.STRING(25)) declare bookingReference: string | null;
  @AllowNull(true) @Column(DataType.BIGINT) declare bookingId: number | null;
  @AllowNull(false) @Column(DataType.STRING(12)) declare status: 'held' | 'confirmed' | 'cancelled';
  @AllowNull(false) @Column(DataType.DATE) declare departureAt: Date;
  @AllowNull(false) @Column(DataType.INTEGER) declare participants: number;
  @AllowNull(false) @Column(DataType.JSONB) declare bookingItems: Array<{ category: string; count: number }>;
  @AllowNull(false) @Column(DataType.DATE) declare expiresAt: Date;
}
