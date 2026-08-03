#!/usr/bin/env python3
"""Build data.js and optional SEO pages from the supplier XLSX using only stdlib."""
from __future__ import annotations

import argparse
import html
import json
import os
import re
import shutil
import statistics
import sys
import urllib.parse
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
CELL_RE = re.compile(r"([A-Z]+)(\d+)")
GENERIC_HEADERS = {
    "продукция", "дополнения", "складская программа", "индивидуальная программа",
    "новинки", "мебель", "детские", "кухни", "гостиные", "прихожие", "аксессуары",
}
TYPE_RULES = [
    ("Фасады", ("фасад", "дверь для модуля")),
    ("Фурнитура и аксессуары", ("направляющ", "опора", "петля", "ручка", "подвес", "крепеж", "доводчик", "цоколь", "карниз", "планка", "подсветка", "фурнитур", "механизм")),
    ("Кровати", ("кровать", "кроват", "ортопедическ", "матрас")),
    ("Столы и столешницы", ("столешниц", "стол ", "стол компьютер", "стол обед", "стол письмен")),
    ("Полки и стеллажи", ("полка", "стеллаж")),
    ("Буфеты", ("буфет",)),
    ("Комоды и тумбы", ("комод", "тумба", "тумбоч")),
    ("Шкафы и пеналы", ("шкаф", "пенал", "гардероб")),
    ("Прихожие", ("прихож", "обувниц", "вешалк")),
    ("Гостиные", ("гостиная", "тв-тумба", "тв тумба")),
    ("Детская мебель", ("детск", "пеленаль")),
    ("Комплекты мебели", ("комплект", "набор мебели", "кухня ", "гостиная ", "прихожая ")),
    ("Кухонные модули", ("кухон", "модуль", "мойка", "сушка")),
]
TYPE_ORDER = [
    "Фасады", "Кухонные модули", "Шкафы и пеналы", "Комоды и тумбы", "Кровати",
    "Столы и столешницы", "Прочее", "Полки и стеллажи", "Гостиные", "Прихожие",
    "Комплекты мебели", "Буфеты", "Фурнитура и аксессуары", "Детская мебель",
]


def col_of(ref: str) -> str:
    match = CELL_RE.match(ref or "")
    return match.group(1) if match else ""


def load_shared_strings(archive: ZipFile) -> list[str]:
    try:
        root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
    except KeyError:
        return []
    result: list[str] = []
    for item in root.findall(f"{{{NS}}}si"):
        result.append("".join(node.text or "" for node in item.iter(f"{{{NS}}}t")))
    return result


def iter_rows(xlsx: Path):
    with ZipFile(xlsx) as archive:
        shared = load_shared_strings(archive)
        with archive.open("xl/worksheets/sheet1.xml") as stream:
            for event, element in ET.iterparse(stream, events=("end",)):
                if element.tag != f"{{{NS}}}row":
                    continue
                row: dict[str, str] = {}
                for cell in element.findall(f"{{{NS}}}c"):
                    ref = cell.attrib.get("r", "")
                    col = col_of(ref)
                    kind = cell.attrib.get("t")
                    value_node = cell.find(f"{{{NS}}}v")
                    if value_node is None:
                        value = ""
                    else:
                        value = value_node.text or ""
                        if kind == "s" and value:
                            try:
                                value = shared[int(value)]
                            except (ValueError, IndexError):
                                pass
                    row[col] = value
                yield row
                element.clear()


def clean_text(value: str) -> str:
    return re.sub(r"\s+", " ", (value or "").strip())


def norm(value: str) -> str:
    value = clean_text(value).lower().replace("ё", "е")
    return re.sub(r"[^a-zа-я0-9]+", " ", value).strip()


def number_value(value: str, default: float = 0.0) -> float:
    try:
        return float(str(value).replace(" ", "").replace(",", "."))
    except (TypeError, ValueError):
        return default


def read_existing_catalog(output: Path) -> tuple[dict, dict[tuple[str, str], tuple[str, str]]]:
    data_path = output / "data.js"
    if not data_path.exists():
        return {}, {}
    text = data_path.read_text("utf-8", errors="ignore")
    meta_match = re.search(r"CATALOG_META\s*=\s*(\{.*?\});\s*globalThis\.CATALOG_DATA", text, re.S)
    data_match = re.search(r"CATALOG_DATA\s*=\s*(\[.*\]);\s*$", text, re.S)
    if not meta_match or not data_match:
        return {}, {}
    try:
        meta = json.loads(meta_match.group(1))
        data = json.loads(data_match.group(1))
    except json.JSONDecodeError:
        return {}, {}
    mapping: dict[tuple[str, str], tuple[str, str]] = {}
    types = meta.get("types", [])
    collections = meta.get("collections", [])
    for item in data:
        try:
            mapping[(str(item[0]), str(item[1]))] = (types[int(item[5])], collections[int(item[6])])
        except (IndexError, TypeError, ValueError):
            continue
    return meta, mapping


def classify_type(name: str) -> str:
    value = f" {norm(name)} "
    for type_name, terms in TYPE_RULES:
        if any(term in value for term in terms):
            return type_name
    return "Прочее"


def clean_header_candidate(value: str) -> str:
    value = clean_text(value)
    value = re.sub(r"^\d+[.)]?\s*", "", value)
    value = re.sub(r"^(фасады?|шкафы?|пеналы?|комоды?|тумбы?|кровати?|столы?|столешницы?|буфеты?|полки?|стеллажи?|кухни?|комплекты?)\s+", "", value, flags=re.I)
    value = re.sub(r"\s+\d+(?:[,.]\d+)?\s*[мxх×].*$", "", value, flags=re.I)
    value = value.strip(" -—,.;")
    return value


def infer_collection(name: str, headers: list[tuple[int, str]], known: list[tuple[str, str]]) -> str:
    haystack = norm(name + " " + " ".join(value for _, value in headers[-5:]))
    for item, normalized in known:
        if normalized in haystack:
            return item
    for _, header in reversed(headers):
        candidate = clean_header_candidate(header)
        normalized = norm(candidate)
        if not candidate or normalized in GENERIC_HEADERS or len(candidate) < 2 or len(candidate) > 80:
            continue
        if re.fullmatch(r"[\d\s.,xх×/-]+", candidate):
            continue
        return candidate
    # Last fallback: text before color/technical brackets, without common product word.
    candidate = re.sub(r"\([^)]*\)", "", clean_text(name))
    candidate = clean_header_candidate(candidate)
    words = candidate.split()
    return " ".join(words[1:4]) if len(words) > 1 else (candidate or "Без коллекции")


def build(source: Path, output: Path) -> tuple[dict, list[list]]:
    existing_meta, existing_mapping = read_existing_catalog(output)
    known_collections = list(existing_meta.get("collections", []))
    known_pairs = sorted(((item, norm(item)) for item in known_collections if len(norm(item)) >= 3), key=lambda pair: len(pair[1]), reverse=True)
    updated = ""
    products_raw: list[dict] = []
    headers: list[tuple[int, str]] = []

    for row in iter_rows(source):
        name_raw = row.get("D", "")
        row_text = " ".join(str(value) for value in row.values())
        if not updated and "цен" in norm(row_text) and re.search(r"\d{2}\.\d{2}\.\d{4}", row_text):
            match = re.search(r"(\d{2}\.\d{2}\.\d{4}(?:\s+\d{1,2}:\d{2})?)", row_text)
            updated = match.group(1) if match else clean_text(row_text).replace("Цены от", "").strip()
        code = clean_text(row.get("B", ""))
        price = number_value(row.get("K", ""), 0)
        name = clean_text(name_raw)
        if not code or not name or price <= 0:
            if name and not code:
                indent = len(name_raw) - len(name_raw.lstrip(" "))
                headers = [(i, h) for i, h in headers if i < indent]
                headers.append((indent, name))
            continue
        weight = round(number_value(row.get("G", ""), 0), 3)
        unit = clean_text(row.get("J", "")) or "шт"
        previous = existing_mapping.get((code, name))
        if previous:
            type_name, collection = previous
        else:
            type_name = classify_type(name)
            collection = infer_collection(name, headers, known_pairs)
        products_raw.append({"code": code, "name": name, "price": int(round(price)), "unit": unit, "weight": weight, "type": type_name, "collection": collection})

    if not products_raw:
        raise RuntimeError("Не удалось найти строки товаров в XLSX")

    # Stable type order; unknowns go to Прочее.
    type_names = TYPE_ORDER[:]
    type_index = {name: index for index, name in enumerate(type_names)}

    collection_counter: dict[str, int] = {}
    for item in products_raw:
        collection_counter[item["collection"]] = collection_counter.get(item["collection"], 0) + 1
    collections = sorted(collection_counter, key=lambda name: (-collection_counter[name], name.lower()))
    collection_index = {name: index for index, name in enumerate(collections)}

    data: list[list] = []
    type_counts = [0] * len(type_names)
    prices: list[int] = []
    for item in products_raw:
        t = type_index.get(item["type"], type_index["Прочее"])
        c = collection_index[item["collection"]]
        type_counts[t] += 1
        prices.append(item["price"])
        data.append([item["code"], item["name"], item["price"], item["unit"], item["weight"], t, c])

    collection_counts = [collection_counter[name] for name in collections]
    meta = {
        "updated": updated or "не указано",
        "count": len(data),
        "sourceRows": len(data),
        "minPrice": min(prices),
        "maxPrice": max(prices),
        "medianPrice": int(round(statistics.median(prices))),
        "types": type_names,
        "typeCounts": type_counts,
        "collections": collections,
        "collectionCounts": collection_counts,
    }
    output.mkdir(parents=True, exist_ok=True)
    payload = "globalThis.CATALOG_META=" + json.dumps(meta, ensure_ascii=False, separators=(",", ":")) + ";\n"
    payload += "globalThis.CATALOG_DATA=" + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n"
    (output / "data.js").write_text(payload, "utf-8")
    return meta, data


def safe_slug(code: str) -> str:
    slug = re.sub(r"[^a-zA-Zа-яА-Я0-9_-]+", "-", code).strip("-").lower()
    return urllib.parse.quote(slug or "product", safe="-_")


def generate_seo(output: Path, site_url: str, meta: dict, data: list[list], generate_pages: bool) -> None:
    site_url = site_url.rstrip("/")
    urls = [(site_url + "/", meta.get("updated", ""))]
    products_dir = output / "products"
    if generate_pages:
        if products_dir.exists():
            shutil.rmtree(products_dir)
        products_dir.mkdir(parents=True)
    for product in data:
        code, name, price, unit, weight, type_i, collection_i = product
        slug = safe_slug(str(code))
        url = f"{site_url}/products/{slug}/"
        urls.append((url, meta.get("updated", "")))
        if not generate_pages:
            continue
        page_dir = products_dir / urllib.parse.unquote(slug)
        page_dir.mkdir(parents=True, exist_ok=True)
        description = f"{meta['types'][type_i]}, коллекция {meta['collections'][collection_i]}. Цена по прайс-листу: {price} ₽ за {unit}."
        schema = {"@context":"https://schema.org","@type":"Product","name":name,"sku":str(code),"category":meta['types'][type_i],"description":description,"offers":{"@type":"Offer","price":str(price),"priceCurrency":"RUB","url":url}}
        target = "../../?product=" + urllib.parse.quote(str(code))
        page = f'''<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{html.escape(name)} — MEBEL SEARCH</title><meta name="description" content="{html.escape(description)}"><link rel="canonical" href="{html.escape(url)}"><meta property="og:type" content="product"><meta property="og:title" content="{html.escape(name)}"><meta property="og:description" content="{html.escape(description)}"><script type="application/ld+json">{json.dumps(schema,ensure_ascii=False).replace('</','<\\/')}</script><meta http-equiv="refresh" content="0;url={html.escape(target)}"></head><body><p><a href="{html.escape(target)}">Открыть товар в каталоге</a></p></body></html>'''
        (page_dir / "index.html").write_text(page, "utf-8")

    sitemap = ['<?xml version="1.0" encoding="UTF-8"?>','<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
    for url, lastmod in urls:
        date_match = re.search(r"(\d{2})\.(\d{2})\.(\d{4})", lastmod or "")
        date = f"{date_match.group(3)}-{date_match.group(2)}-{date_match.group(1)}" if date_match else ""
        sitemap.append(f"  <url><loc>{html.escape(url)}</loc>{f'<lastmod>{date}</lastmod>' if date else ''}</url>")
    sitemap.append("</urlset>")
    (output / "sitemap.xml").write_text("\n".join(sitemap), "utf-8")
    (output / "robots.txt").write_text(f"User-agent: *\nAllow: /\nSitemap: {site_url}/sitemap.xml\n", "utf-8")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", default="source/catalog.xlsx")
    parser.add_argument("--output", default=".")
    parser.add_argument("--site-url", default=os.environ.get("SITE_URL", ""))
    parser.add_argument("--generate-pages", action="store_true")
    args = parser.parse_args()
    source = Path(args.source).resolve()
    output = Path(args.output).resolve()
    if not source.exists():
        print(f"Файл не найден: {source}", file=sys.stderr)
        return 2
    meta, data = build(source, output)
    if args.site_url:
        generate_seo(output, args.site_url, meta, data, args.generate_pages)
    print(f"Готово: {len(data):,} товаров, {len(meta['types'])} типов, {len(meta['collections'])} коллекций")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
