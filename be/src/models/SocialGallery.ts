import {AllowNull,AutoIncrement,Column,DataType,Default,Model,PrimaryKey,Table} from 'sequelize-typescript';
import type {GalleryChild,GalleryFeedSettings,GalleryMediaKind} from '../services/socialGalleryPolicy.js';
export type GallerySourceState={
  profile?:{id:string;username:string;mediaCount:number;followersCount:number;followsCount:number};
  cursor?:string|null;runId?:string|null;scanStartedAt?:string|null;scannedCount?:number;lastSuccessAt?:string|null;lastAttemptAt?:string|null;
  requestedAt?:string|null;nextAttemptAt?:string|null;error?:{code:string;at:string}|null;
  token?:{expiresAt:number;dataAccessExpiresAt:number;isValid:boolean};
};
@Table({tableName:'social_gallery_sources',timestamps:true,underscored:true})
export class SocialGallerySource extends Model{
  @PrimaryKey @Column(DataType.STRING(40)) declare id:string;
  @AllowNull(false) @Default({}) @Column(DataType.JSONB) declare state:GallerySourceState;
  @AllowNull(true) @Column(DataType.STRING(36)) declare leaseOwner:string|null;
  @AllowNull(true) @Column(DataType.DATE) declare leaseUntil:Date|null;
  declare createdAt:Date;declare updatedAt:Date;
}
@Table({tableName:'social_gallery_media',timestamps:true,underscored:true})
export class SocialGalleryMedia extends Model{
  @PrimaryKey @Column(DataType.STRING(40)) declare id:string;
  @AllowNull(false) @Column(DataType.STRING(40)) declare accountId:string;
  @AllowNull(false) @Column(DataType.STRING(16)) declare kind:GalleryMediaKind;
  @AllowNull(false) @Default('') @Column(DataType.TEXT) declare caption:string;
  @AllowNull(false) @Column(DataType.TEXT) declare permalink:string;
  @AllowNull(false) @Column(DataType.DATE) declare publishedAt:Date;
  @AllowNull(true) @Column(DataType.TEXT) declare mediaUrl:string|null;
  @AllowNull(true) @Column(DataType.TEXT) declare thumbnailUrl:string|null;
  @AllowNull(true) @Column(DataType.TEXT) declare metaAltText:string|null;
  @AllowNull(false) @Default([]) @Column(DataType.JSONB) declare children:GalleryChild[];
  @AllowNull(false) @Default(true) @Column(DataType.BOOLEAN) declare available:boolean;
  @AllowNull(false) @Default(false) @Column(DataType.BOOLEAN) declare hidden:boolean;
  @AllowNull(false) @Default([]) @Column(DataType.JSONB) declare productIds:number[];
  @AllowNull(false) @Default([]) @Column(DataType.JSONB) declare tags:string[];
  @AllowNull(false) @Default(0) @Column(DataType.INTEGER) declare curationVersion:number;
  @AllowNull(true) @Column(DataType.STRING(36)) declare lastSeenRunId:string|null;
  @AllowNull(false) @Column(DataType.DATE) declare lastCheckedAt:Date;
  @AllowNull(true) @Column(DataType.TEXT) declare embedHtml:string|null;
  @AllowNull(true) @Column(DataType.DATE) declare embedExpiresAt:Date|null;
  declare createdAt:Date;declare updatedAt:Date;
}
@Table({tableName:'social_gallery_feeds',timestamps:true,underscored:true})
export class SocialGalleryFeed extends Model{
  @PrimaryKey @AutoIncrement @Column(DataType.INTEGER) declare id:number;
  @AllowNull(false) @Column(DataType.STRING(64)) declare slug:string;
  @AllowNull(false) @Column(DataType.STRING(180)) declare name:string;
  @AllowNull(false) @Column(DataType.STRING(40)) declare accountId:string;
  @AllowNull(false) @Default(false) @Column(DataType.BOOLEAN) declare enabled:boolean;
  @AllowNull(false) @Default(false) @Column(DataType.BOOLEAN) declare archived:boolean;
  @AllowNull(false) @Column(DataType.JSONB) declare settings:GalleryFeedSettings;
  declare createdAt:Date;declare updatedAt:Date;
}
@Table({tableName:'social_gallery_feed_items',timestamps:true,underscored:true})
export class SocialGalleryFeedItem extends Model{
  @PrimaryKey @Column(DataType.INTEGER) declare feedId:number;
  @PrimaryKey @Column(DataType.STRING(40)) declare mediaId:string;
  @AllowNull(false) @Column(DataType.STRING(16)) declare state:'include'|'exclude';
  @AllowNull(false) @Default(false) @Column(DataType.BOOLEAN) declare pinned:boolean;
  @AllowNull(false) @Default(0) @Column(DataType.INTEGER) declare position:number;
  @AllowNull(true) @Column(DataType.TEXT) declare captionOverride:string|null;
  @AllowNull(true) @Column(DataType.TEXT) declare altText:string|null;
  declare createdAt:Date;declare updatedAt:Date;
}
export const socialGalleryModels=[SocialGallerySource,SocialGalleryMedia,SocialGalleryFeed,SocialGalleryFeedItem];
