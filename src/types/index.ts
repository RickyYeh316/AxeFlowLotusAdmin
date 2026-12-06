import { Timestamp } from 'firebase/firestore';

export type VehicleType = 'standard' | 'suv' | 'luxury';

export enum OrderStatus {
  SCHEDULED = "SCHEDULED", // 預約池／尚未正式履約
  PENDING = "PENDING", // 用戶送出叫車 (即時/預約)
  MATCHING = "MATCHING", // 系統開始派車
  ACCEPTED = "ACCEPTED", // 司機接單
  ARRIVED = "ARRIVED", // 司機抵達
  IN_PROGRESS = "IN_PROGRESS", // 搭乘中
  COMPLETED = "COMPLETED", // 行程結束
  CANCELLED_BY_SYSTEM = "CANCELLED_BY_SYSTEM", // 系統取消
  CANCELLED_BY_USER = "CANCELLED_BY_USER", // 用戶取消
  DRIVER_CANCELLED = "DRIVER_CANCELLED", // 司機接單後取消，等待用戶決定重派或取消
  NO_SHOW = "NO_SHOW", // 司機標記用戶棄單
  FAILED_MATCH = "FAILED_MATCH", // 媒合失敗 (無人接單)
}

export enum DriverTripStatus {
  OFFLINE = "OFFLINE", // 未上線/未報班
  IDLE = "IDLE", // 上線空車中
  BUSY = "BUSY", // 私人忙碌
  IN_QUEUE = "IN_QUEUE", // 排班熱區等待中
  DISPATCHED = "DISPATCHED", // 收到派單/媒合中
  EN_ROUTE = "EN_ROUTE", // 確認接單前往中
  ARRIVED = "ARRIVED", // 抵達上車點
  IN_SERVICE = "IN_SERVICE", // 載客中
}

export enum DriverAccountStatus {
  PENDING = "PENDING",     // 新司機，等待開通
  ACTIVE = "ACTIVE",       // 帳號正常開通
  SUSPENDED = "SUSPENDED", // 帳號停權
  ARCHIVED = "ARCHIVED", // 司機可恢復封存
}

export enum UserTripStatus {
  IDLE = "IDLE", // 正常狀態可叫車
  REQUESTING = "REQUESTING", // 叫車媒合中
  IN_TRIP = "IN_TRIP", // 行程進行中
}

export enum UserAccountStatus {
  DELETED = "DELETED", // 不可逆封存
  ACTIVE = "ACTIVE", // 帳號正常開通
  BANNED = "BANNED", // 帳號停權
}

export interface LocationData {
  lat: number;
  lng: number;
  bearing?: number;
  speed?: number;
  updatedAt: Timestamp;
}

export interface Driver {
  email: string; // document id / UID
  id?: string; // UID
  name: string;
  plateNumber: string; // Negotiated 車牌
  carPlate?: string; // Compatibility alias
  tripStatus: DriverTripStatus;
  accountStatus: DriverAccountStatus;
  avatar?: string; // UI avatar
  phone?: string; // UI phone
  carColor?: string; // Optional metadata
  note?: string; // 司機管理備註
  carMaker?: string; // Optional metadata
  carModel?: string; // Optional metadata
  currentLocation?: LocationData;
  targetLocation?: {
    lat: number;
    lng: number;
  };
  currentOrderId?: string;
  queueId?: string;
  blockedUserIds?: string[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
  // Compatibility helpers
  working?: boolean;
  isWorking?: boolean;
  loginCount?: number;
  lastLoginAt?: Timestamp;
}

export interface User {
  id?: string; // UID / LINE UID
  userId: string; // 乘客內碼，資料與操作關聯保持
  passengerNumber?: string; // 外顯乘客編號，保留前導零
  passengerName: string; // 會員目前姓名；訂單另存建單時快照
  tripStatus: UserTripStatus;
  accountStatus: UserAccountStatus;
  currentOrderId?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  // Compatibility helpers
  pictureUrl?: string;
  statusMessage?: string;
  role?: string;
  loginCount?: number;
  lastLoginAt?: Timestamp;
}

export interface Order {
  id: string; // document id
  readableId?: string; // 人類可讀短編號
  userId: string; // passenger UID
  passengerId?: string; // Compatibility alias
  driverId?: string;
  status: OrderStatus;
  pickupLocation: {
    lat: number;
    lng: number;
    address?: string;
  };
  destination?: {
    lat: number;
    lng: number;
    address?: string;
  };
  isElderlyCare: boolean;
  isScheduled: boolean;
  scheduledTime?: Timestamp;
  reservationState?: string;
  reservationEventId?: string;
  couponId?: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  // UI joins / Compatibility helpers
  passengerName?: string;
  passengerAvatar?: string;
  driverName?: string;
  carPlate?: string;
  startAddress?: string;
  endAddress?: string;
  statusText?: string;
  fare?: number;
}

export interface Coupon {
  couponCode: string; // document id
  title: string;
  description: string;
  discountAmount: number;
  minOrderAmount: number;
  expiryDate: any;
  status: 'active' | 'inactive';
  createdAt?: any;
  updatedAt?: any;
}

export interface Admin {
  email: string; // document id
  name?: string;
  createdAt?: any;
}
