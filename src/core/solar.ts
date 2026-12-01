/**
 * 太阳位置计算 —— NOAA Solar Position Algorithm (Reduced Accuracy)
 * 参考: NOAA ESRL Global Monitoring Laboratory, "Solar Calculation Details"
 *   https://gml.noaa.gov/grad/solcalc/calcdetails.html
 *
 * 精度: 太阳天顶角/方位角误差约 0.01° 量级,对应时间误差远小于 1 分钟。
 * 角度约定:
 *   - 经度东经为正、西经为负;纬度北纬为正
 *   - 方位角自正北顺时针 0~360°
 *   - 时间为当地钟表时间 + 显式 UTC 偏移(不依赖浏览器时区,保证项目可跨时区)
 */

const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;

export interface SolarTimeInput {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number; // 0-23.5,钟表时间(当地)
  minute: number;
  second?: number;
  tzOffsetHours: number; // UTC 偏移,东八区 = 8
  latitude: number; // 度
  longitude: number; // 度,东正西负
}

export interface SolarResult {
  julianDay: number;
  julianCentury: number;
  declinationDeg: number;
  equationOfTimeMin: number;
  /** 真太阳时(分钟,0-1440) */
  trueSolarTimeMin: number;
  hourAngleDeg: number;
  /** 几何(未修正蒙气差)太阳高度角 */
  solarElevationDeg: number;
  solarZenithDeg: number;
  /** 蒙气差修正后的视高度角 */
  apparentElevationDeg: number;
  /** 方位角,正北顺时针 */
  solarAzimuthDeg: number;
  /** ENU 站心坐标系单位太阳光方向(指向太阳):x 东, y 北, z 天顶 */
  sunVectorENU: { x: number; y: number; z: number };
}

/**
 * 儒略日(Meeus《天文算法》7.1,公历整数算法,对所有公历日期有效)
 * @param hourFraction 日内小时分数(0~24,允许越界,语义由调用方约定为本地或 UTC)
 */
export function julianDay(year: number, month: number, day: number, hourFraction = 0): number {
  let y = year;
  let m = month;
  if (m <= 2) {
    y -= 1;
    m += 12;
  }
  const a = Math.floor(y / 100);
  const b = 2 - a + Math.floor(a / 4);
  return (
    Math.floor(365.25 * (y + 4716)) +
    Math.floor(30.6001 * (m + 1)) +
    day +
    b -
    1524.5 +
    hourFraction / 24
  );
}

/**
 * NOAA 电子表同款 JD(单元格 F2: D2+2415018.5+E2-B5/24)
 * 电子表 D2 是 1900 日期序列,加 2415018.5 后恰为标准 Meeus 儒略日,
 * 故直接用 Meeus JD(本地零点)+ (本地小时 - tz)/24。
 */
function noaaJulianDay(input: SolarTimeInput): number {
  const localHourFraction =
    (input.hour * 3600 + input.minute * 60 + (input.second ?? 0)) / 3600;
  return julianDay(
    input.year,
    input.month,
    input.day,
    localHourFraction - input.tzOffsetHours,
  );
}

export function julianCentury(jd: number): number {
  return (jd - 2451545) / 36525;
}

/** 蒙气差(角秒),NOAA 分段公式 */
function atmosphericRefractionArcsec(elevationDeg: number): number {
  if (elevationDeg > 85) return 0;
  if (elevationDeg > 5) {
    const t = Math.tan(elevationDeg * RAD);
    return 58.1 / t - 0.07 / (t * t * t) + 0.000086 / (t ** 5);
  }
  if (elevationDeg > -0.575) {
    const e = elevationDeg;
    return 1735 + e * (-518.2 + e * (103.4 + e * (-12.79 + e * 0.711)));
  }
  return -20.772 / Math.tan(elevationDeg * RAD);
}

export function solarPosition(input: SolarTimeInput): SolarResult {
  const { hour, minute, second = 0, tzOffsetHours, latitude, longitude } = input;

  const jd = noaaJulianDay(input);
  const T = julianCentury(jd);

  // 1. 轨道要素
  const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);

  // 2. 中心差
  const Mr = M * RAD;
  const C =
    Math.sin(Mr) * (1.914602 - T * (0.004817 + 0.000014 * T)) +
    Math.sin(2 * Mr) * (0.019993 - 0.000101 * T) +
    Math.sin(3 * Mr) * 0.000289;

  const sunTrueLong = L0 + C;
  const sunAppLong = sunTrueLong - 0.00569 - 0.00478 * Math.sin((125.04 - 1934.136 * T) * RAD);

  // 3. 黄赤交角
  const sec = 1 / 3600;
  const meanObliq =
    23 +
    (26 + ((46.215 - T * (46.815 + T * (0.00059 - T * 0.001813)))) / 60) / 60;
  const obliq = meanObliq + 0.00256 * Math.cos((125.04 - 1934.136 * T) * RAD);

  // 4. 赤纬
  const decl = Math.asin(Math.sin(obliq * RAD) * Math.sin(sunAppLong * RAD)) * DEG;

  // 5. 时差(分钟)
  const y = Math.tan((obliq / 2) * RAD) ** 2;
  const eqTime =
    4 *
    DEG *
    (y * Math.sin(2 * L0 * RAD) -
      2 * e * Math.sin(Mr) +
      4 * e * y * Math.sin(Mr) * Math.cos(2 * L0 * RAD) -
      0.5 * y * y * Math.sin(4 * L0 * RAD) -
      1.25 * e * e * Math.sin(2 * Mr));

  // 6. 真太阳时(电子表 AB2):TST = MOD(本地分钟 + 时差 + 4*经度 - 60*tz; 1440)
  const clockMinutes = hour * 60 + minute + second / 60;
  const trueSolarTime =
    ((clockMinutes + eqTime + 4 * longitude - 60 * tzOffsetHours) % 1440 + 1440) % 1440;

  // 7. 时角(电子表 AC2):上午取 +180 分支,下午取 -180 分支
  const tstQuarter = trueSolarTime / 4;
  const hourAngle = tstQuarter < 0 ? tstQuarter + 180 : tstQuarter - 180;

  // 8. 天顶角 / 高度角(电子表 AD2/AE2)
  const latR = latitude * RAD;
  const declR = decl * RAD;
  const haR = hourAngle * RAD;
  const cosZenith =
    Math.sin(latR) * Math.sin(declR) + Math.cos(latR) * Math.cos(declR) * Math.cos(haR);
  const zenith = Math.acos(Math.min(1, Math.max(-1, cosZenith))) * DEG;
  const elevation = 90 - zenith;

  // 9. 方位角(自正北顺时针 0~360°)
  // Meeus《天文算法》式 13.5 的 atan2 形式:与 NOAA 电子表 ACOS 分段公式在
  // 天顶距 >5° 区域数值等价(偏差 <2e-6°),且在太阳过天顶处无 ACOS 奇点。
  // 注意:太阳直射点经过天顶时方位角物理上不连续(正午前后分处东南/西南)。
  const azMeeus =
    Math.atan2(
      Math.sin(haR),
      Math.cos(haR) * Math.sin(latR) - Math.tan(declR) * Math.cos(latR),
    ) * DEG;
  const az = (azMeeus + 180 + 360) % 360;

  // 9. 蒙气差
  const refr = atmosphericRefractionArcsec(elevation) * sec;
  const apparentElevation = elevation + refr;

  // 10. ENU 单位向量(用几何高度角)
  const elR = elevation * RAD;
  const azR = az * RAD;
  const sunVectorENU = {
    x: Math.cos(elR) * Math.sin(azR), // 东
    y: Math.cos(elR) * Math.cos(azR), // 北
    z: Math.sin(elR), // 天顶
  };

  return {
    julianDay: jd,
    julianCentury: T,
    declinationDeg: decl,
    equationOfTimeMin: eqTime,
    trueSolarTimeMin: trueSolarTime,
    hourAngleDeg: hourAngle,
    solarElevationDeg: elevation,
    solarZenithDeg: zenith,
    apparentElevationDeg: apparentElevation,
    solarAzimuthDeg: az,
    sunVectorENU,
  };
}

export interface SunriseSunsetResult {
  /** 当地钟表时间(分钟),极昼/极夜为 null */
  sunrise: number | null;
  sunset: number | null;
  solarNoon: number | null;
  daylightMinutes: number | null;
  polar: 'normal' | 'polar-day' | 'polar-night';
}

/**
 * 日出日落(视地心算法,地平线下 -0.833° 阈值:蒙气差 + 太阳半径)
 */
export function sunriseSunset(
  date: { year: number; month: number; day: number },
  location: { latitude: number; longitude: number; tzOffsetHours: number },
): SunriseSunsetResult {
  // 取当日 12 点算赤纬/时差,日内视为常量
  const noon = solarPosition({
    ...date,
    hour: 12,
    minute: 0,
    tzOffsetHours: location.tzOffsetHours,
    latitude: location.latitude,
    longitude: location.longitude,
  });
  const latR = location.latitude * RAD;
  const declR = noon.declinationDeg * RAD;
  const zenith = 90.833 * RAD;

  const cosHa =
    (Math.cos(zenith) / (Math.cos(latR) * Math.cos(declR)) -
      Math.tan(latR) * Math.tan(declR));

  if (cosHa > 1) {
    return { sunrise: null, sunset: null, solarNoon: null, daylightMinutes: 0, polar: 'polar-night' };
  }
  if (cosHa < -1) {
    return { sunrise: null, sunset: null, solarNoon: null, daylightMinutes: 1440, polar: 'polar-day' };
  }
  const ha = Math.acos(cosHa) * DEG;
  const solarNoonMin = 720 - 4 * location.longitude - noon.equationOfTimeMin + location.tzOffsetHours * 60;
  const sunrise = solarNoonMin - 4 * ha;
  const sunset = solarNoonMin + 4 * ha;
  return {
    sunrise,
    sunset,
    solarNoon: solarNoonMin,
    daylightMinutes: 8 * ha,
    polar: 'normal',
  };
}

/** 二十四节气近似日期表(用于节气快捷选择,日序数,平年) */
export const SOLAR_TERMS: ReadonlyArray<{ name: string; month: number; day: number }> = [
  { name: '小寒', month: 1, day: 6 },
  { name: '大寒', month: 1, day: 20 },
  { name: '立春', month: 2, day: 4 },
  { name: '雨水', month: 2, day: 19 },
  { name: '惊蛰', month: 3, day: 6 },
  { name: '春分', month: 3, day: 21 },
  { name: '清明', month: 4, day: 5 },
  { name: '谷雨', month: 4, day: 20 },
  { name: '立夏', month: 5, day: 6 },
  { name: '小满', month: 5, day: 21 },
  { name: '芒种', month: 6, day: 6 },
  { name: '夏至', month: 6, day: 21 },
  { name: '小暑', month: 7, day: 7 },
  { name: '大暑', month: 7, day: 23 },
  { name: '立秋', month: 8, day: 8 },
  { name: '处暑', month: 8, day: 23 },
  { name: '白露', month: 9, day: 8 },
  { name: '秋分', month: 9, day: 23 },
  { name: '寒露', month: 10, day: 8 },
  { name: '霜降', month: 10, day: 24 },
  { name: '立冬', month: 11, day: 7 },
  { name: '小雪', month: 11, day: 22 },
  { name: '大雪', month: 12, day: 7 },
  { name: '冬至', month: 12, day: 22 },
];

/** 分钟数格式化为 HH:MM */
export function formatMinutes(min: number): string {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return `${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
