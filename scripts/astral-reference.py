"""独立参照实现:基于 astral 3.2(其算法源自 Meeus《天文算法》),输出 JSON。
仅被 scripts/validate-solar.mjs 调用,不参与应用构建。
用法: python astral-reference.py '["city|lat|lon|tzname|y|m|d|h1,h2,...", ...]'
"""
import json
import sys
from datetime import date, datetime
from zoneinfo import ZoneInfo

from astral import LocationInfo
from astral.sun import sun, elevation, azimuth


def main() -> None:
    cases = json.loads(sys.argv[1])
    out = {}
    for item in cases:
        city, lat, lon, tzname, y, m, d, hours = item.split("|")
        loc = LocationInfo(city, "test", tzname, float(lat), float(lon))
        tz = ZoneInfo(tzname)
        the_date = date(int(y), int(m), int(d))
        s = sun(loc.observer, date=the_date, tzinfo=tz)
        out[f"{city}|rise"] = {
            "sunrise": s["sunrise"].strftime("%H:%M"),
            "sunset": s["sunset"].strftime("%H:%M"),
            "noon": s["noon"].strftime("%H:%M"),
        }
        for h in hours.split(","):
            hf = float(h)
            hi = int(hf)
            mi = round((hf - hi) * 60)
            dt = datetime(int(y), int(m), int(d), hi, mi, tzinfo=tz)
            # key 与 JS 端 `${city}|${h}` 拼接结果保持一致(JS 数字字符串规则)
            key_h = str(int(hf)) if hf == int(hf) else str(hf)
            out[f"{city}|{key_h}"] = {
                "elevation": elevation(loc.observer, dt),
                "azimuth": azimuth(loc.observer, dt),
            }
    print(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()
