/**
 * 太阳位置算法 —— Meeus《Astronomical Algorithms》ch.25 与 NOAA Solar Calculator 同源。
 *
 * 精度说明（决定"误差 < 1 分钟"的关键）：
 * - 平黄经/平近点角/中心差/黄赤交角采用 NOAA 精度截断公式，
 *   视黄经含章动与光行差修正（OMEGA 项），太阳位置误差约 ±0.01°；
 * - 时差 EoT 按 NOAA 闭式公式计算，真太阳时换算误差 < 0.1 分钟；
 * - 高度角同时给出几何高度与视高度（折射仅用于日出没判定与展示）；
 * - 方向向量由天球坐标（赤纬 δ、时角 H）直接旋转到本地 ENU，
 *   方位角 A = atan2(东, 北)，不存在象限歧义。
 */
import { deg2rad, julianCentury, normalizeDeg, rad2deg } from './julian';

export interface SunPosition {
  /** 几何太阳高度角 h，度（地平线上为正，不含折射） */
  altitude: number;
  /** 视太阳高度角，度（含标准大气折射，仅用于日出没/展示） */
  apparentAltitude: number;
  /** 太阳方位角 A，度，自正北顺时针：北=0 东=90 南=180 西=270 */
  azimuth: number;
  /** 赤纬 δ，度 */
  declination: number;
  /** 时差 EoT，分钟（真太阳时减平太阳时，>0 表示日晷快于钟表） */
  equationOfTime: number;
  /** 真太阳时角 H，度，正午 0，上午负、下午正 */
  hourAngle: number;
  /** 太阳方向单位向量（本地 ENU：x=东 y=北 z=天顶），几何方向 */
  direction: { x: number; y: number; z: number };
}

/** 地理坐标：纬度北纬正、经度东经正 */
export interface GeoLocation {
  latitude: number;
  longitude: number;
}

const sind = (d: number) => Math.sin(deg2rad(d));
const cosd = (d: number) => Math.cos(deg2rad(d));
const tand = (d: number) => Math.tan(deg2rad(d));
const asind = (x: number) => rad2deg(Math.asin(Math.max(-1, Math.min(1, x))));
const atan2d = (y: number, x: number) => rad2deg(Math.atan2(y, x));

/** 太阳轨道要素（中间量，供节气反求与复核测试使用） */
export interface SolarElements {
  apparentLongitude: number;
  declination: number;
  equationOfTime: number;
  epsilon: number;
}

/** 计算给定儒略日（UT）的太阳轨道要素（NOAA 精度截断公式） */
export function solarElements(jd: number): SolarElements {
  const T = julianCentury(jd);

  // 1. 太阳平黄经 L0、平近点角 M、偏心率 e
  const L0 = normalizeDeg(280.46646 + T * (36000.76983 + T * 0.0003032));
  const M = normalizeDeg(357.52911 + T * (35999.05029 - T * 0.0001537));
  const e = 0.016708634 - T * (0.000042037 + T * 0.0000001267);

  // 2. 中心差 C -> 真黄经 -> 视黄经（章动 + 光行差）
  const C =
    sind(M) * (1.914602 - T * (0.004817 + T * 0.000014)) +
    sind(2 * M) * (0.019993 - T * 0.000101) +
    sind(3 * M) * 0.000289;
  const trueLong = L0 + C;
  const omega = 125.04 - 1934.136 * T;
  const apparentLongitude = trueLong - 0.00569 - 0.00478 * sind(omega);

  // 3. 平黄赤交角 ε0 与视黄赤交角 ε
  const epsilon0 =
    23 +
    (26 +
      (21.448 - T * (468.15 + T * (0.00059 - T * 0.001813))) / 60) /
      60;
  const epsilon = epsilon0 + 0.00256 * cosd(omega);

  // 4. 太阳赤纬 δ
  const declination = asind(sind(epsilon) * sind(apparentLongitude));

  // 5. 时差 EoT（分钟）
  const y = Math.tan(deg2rad(epsilon / 2)) ** 2;
  const eqTimeRad =
    y * sind(2 * L0) -
    2 * e * sind(M) +
    4 * e * y * sind(M) * cosd(2 * L0) -
    0.5 * y * y * sind(4 * L0) -
    1.25 * e * e * sind(2 * M);
  const equationOfTime = 4 * rad2deg(eqTimeRad);

  return { apparentLongitude: normalizeDeg(apparentLongitude), declination, equationOfTime, epsilon };
}

/**
 * 给定儒略日（UT）时刻的太阳位置。
 * 中间量命名与 NOAA Solar Position Algorithm 工作表一致，便于对照复核。
 */
export function sunPosition(jd: number, geo: GeoLocation): SunPosition {
  const { declination, equationOfTime } = solarElements(jd);
  // 6. 真太阳时角 H
  // jd 起算于当日 0 时 UT：(jd + 0.5) % 1 即 UT 日内小数
  const utMinutes = ((((jd + 0.5) % 1) + 1) % 1) * 1440;
  // 东经为正：地方平太阳时 = UT + 4λ（地球每度 4 分钟，东边先见太阳），
  // 真太阳时再 + EoT；时角 H = TST/4 - 180（正午 0，上午负下午正）。
  const trueSolarTimeMin = utMinutes + 4 * geo.longitude + equationOfTime;
  let hourAngle = trueSolarTimeMin / 4 - 180;
  if (hourAngle < -180) hourAngle += 360;
  if (hourAngle > 180) hourAngle -= 360;

  // 7. 天球坐标 (δ, H) -> 本地 ENU 单位向量
  //    E = -cosδ sinH
  //    N =  sinδ cosφ - cosδ cosH sinφ
  //    U =  sinδ sinφ + cosδ cosH cosφ
  const phi = geo.latitude;
  const sinDec = sind(declination);
  const cosDec = cosd(declination);
  const sinH = sind(hourAngle);
  const cosH = cosd(hourAngle);
  const east = -cosDec * sinH;
  const north = sinDec * cosd(phi) - cosDec * cosH * sind(phi);
  const up = sinDec * sind(phi) + cosDec * cosH * cosd(phi);

  const altitude = asind(up);
  const apparentAltitude = altitude + atmosphericRefraction(altitude);
  const azimuth = normalizeDeg(atan2d(east, north));

  return {
    altitude,
    apparentAltitude,
    azimuth,
    declination,
    equationOfTime,
    hourAngle,
    direction: { x: east, y: north, z: up },
  };
}

/** NOAA 标准大气折射修正（度），输入几何高度（度） */
function atmosphericRefraction(trueAltitude: number): number {
  if (trueAltitude > 85) return 0;
  if (trueAltitude > 5) {
    return 1 / tand(trueAltitude + 7.31 / (trueAltitude + 4.4)) / 3600;
  }
  if (trueAltitude > -0.575) {
    return (
      (1735 +
        trueAltitude *
          (-518.2 +
            trueAltitude *
              (103.4 + trueAltitude * (-12.79 + trueAltitude * 0.711)))) /
      3600
    );
  }
  return -20.778 / tand(trueAltitude) / 3600;
}

/** 日出/日落判定的视太阳高度（-50' = -34' 折射 -16' 视半径） */
export const SUN_RISE_SET_ALTITUDE = -0.833;

export interface SunTimes {
  /** 日出（本地标准时，小时小数） */
  sunrise: number;
  /** 正午（本地标准时，小时小数） */
  solarNoon: number;
  /** 日落（本地标准时，小时小数） */
  sunset: number;
  /** 极昼/极夜标记，正常地区为 false */
  polarDay: boolean;
  polarNight: boolean;
}

/**
 * 计算某日日出/日落/正午（本地标准时小时小数）。
 * 赤纬取当日 UT 正午值（一日内变化 < 0.1°，对结果影响秒级）。
 */
export function sunTimes(
  jdMidnightUT: number,
  geo: GeoLocation,
  utcOffsetHours: number,
): SunTimes {
  const noon = sunPosition(jdMidnightUT + 0.5, geo);
  const cosH0 =
    (cosd(90 - SUN_RISE_SET_ALTITUDE) -
      sind(geo.latitude) * sind(noon.declination)) /
    (cosd(geo.latitude) * cosd(noon.declination));

  if (cosH0 < -1) {
    return { sunrise: NaN, solarNoon: NaN, sunset: NaN, polarDay: true, polarNight: false };
  }
  if (cosH0 > 1) {
    return { sunrise: NaN, solarNoon: NaN, sunset: NaN, polarDay: false, polarNight: true };
  }
  const H0 = rad2deg(Math.acos(cosH0)); // 半日长度（度）

  // 太阳正午：TST=720，即 utMin + 4λ_east + EoT = 720
  // => 正午 UT 分钟 = 720 - 4λ_east - EoT
  const noonUtMin = 720 - 4 * geo.longitude - noon.equationOfTime;
  const toLocal = (utMin: number) => (utMin + utcOffsetHours * 60) / 60;
  return {
    sunrise: toLocal(noonUtMin - H0 * 4),
    solarNoon: toLocal(noonUtMin),
    sunset: toLocal(noonUtMin + H0 * 4),
    polarDay: false,
    polarNight: false,
  };
}
