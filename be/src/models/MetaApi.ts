import {AllowNull,Column,DataType,Default,Model,PrimaryKey,Table} from 'sequelize-typescript';
export type MetaEncryptedValue={encryptedValue:string;iv:string;tag:string};
export type MetaOperationStatus='prepared'|'running'|'completed'|'failed'|'uncertain'|'expired';
@Table({tableName:'meta_api_operations',timestamps:true,underscored:true})
export class MetaApiOperation extends Model{
  @PrimaryKey @Column(DataType.STRING(36)) declare id:string;
  @AllowNull(false) @Column(DataType.INTEGER) declare actorId:number;
  @AllowNull(false) @Column(DataType.STRING(32)) declare feature:string;
  @AllowNull(false) @Column(DataType.STRING(16)) declare credential:string;
  @AllowNull(false) @Column(DataType.STRING(8)) declare method:string;
  @AllowNull(false) @Column(DataType.STRING(500)) declare path:string;
  @AllowNull(false) @Column(DataType.STRING(64)) declare assetId:string;
  @AllowNull(false) @Column(DataType.STRING(64)) declare digest:string;
  @AllowNull(false) @Column(DataType.STRING(16)) declare status:MetaOperationStatus;
  @AllowNull(false) @Column(DataType.JSONB) declare requestCipher:MetaEncryptedValue;
  @AllowNull(true) @Column(DataType.JSONB) declare responseCipher:MetaEncryptedValue|null;
  @AllowNull(true) @Column(DataType.INTEGER) declare httpStatus:number|null;
  @AllowNull(true) @Column(DataType.STRING(64)) declare errorCode:string|null;
  @AllowNull(false) @Column(DataType.DATE) declare expiresAt:Date;
  @AllowNull(true) @Column(DataType.DATE) declare executedAt:Date|null;
  @AllowNull(true) @Column(DataType.DATE) declare completedAt:Date|null;
  @AllowNull(true) @Column(DataType.DATE) declare reviewedAt:Date|null;
  @AllowNull(true) @Column(DataType.INTEGER) declare reviewedBy:number|null;
  @AllowNull(true) @Column(DataType.STRING(500)) declare reviewReason:string|null;
  declare createdAt:Date;declare updatedAt:Date;
}
@Table({tableName:'meta_api_resources',timestamps:true,underscored:true})
export class MetaApiResource extends Model{
  @PrimaryKey @Column(DataType.STRING(16)) declare host:string;
  @PrimaryKey @Column(DataType.STRING(64)) declare assetId:string;
  @PrimaryKey @Column(DataType.STRING(120)) declare resourceId:string;
  @AllowNull(false) @Column(DataType.DATE) declare seenAt:Date;
  declare createdAt:Date;declare updatedAt:Date;
}
@Table({tableName:'meta_api_state',timestamps:true,underscored:true})
export class MetaApiState extends Model{
  @PrimaryKey @Column(DataType.STRING(120)) declare id:string;
  @AllowNull(false) @Default({}) @Column(DataType.JSONB) declare data:Record<string,unknown>;
  declare createdAt:Date;declare updatedAt:Date;
}
@Table({tableName:'meta_api_oauth_states',timestamps:true,underscored:true})
export class MetaApiOAuthState extends Model{
  @PrimaryKey @Column(DataType.STRING(64)) declare id:string;
  @AllowNull(false) @Column(DataType.INTEGER) declare actorId:number;
  @AllowNull(false) @Column(DataType.STRING(16)) declare provider:string;
  @AllowNull(false) @Default({}) @Column(DataType.JSONB) declare context:Record<string,unknown>;
  @AllowNull(false) @Column(DataType.DATE) declare expiresAt:Date;
  @AllowNull(true) @Column(DataType.DATE) declare consumedAt:Date|null;
  declare createdAt:Date;declare updatedAt:Date;
}
@Table({tableName:'meta_api_webhook_events',timestamps:true,underscored:true})
export class MetaApiWebhookEvent extends Model{
  @PrimaryKey @Column(DataType.STRING(64)) declare id:string;
  @AllowNull(false) @Column(DataType.STRING(64)) declare assetId:string;
  @AllowNull(false) @Column(DataType.STRING(32)) declare objectType:string;
  @AllowNull(false) @Column(DataType.JSONB) declare payloadCipher:MetaEncryptedValue;
  @AllowNull(false) @Default('received') @Column(DataType.STRING(16)) declare status:string;
  declare createdAt:Date;declare updatedAt:Date;
}
export const metaApiModels=[MetaApiOperation,MetaApiResource,MetaApiState,MetaApiOAuthState,MetaApiWebhookEvent];
