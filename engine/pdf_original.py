"""Resolve and render a versioned original. Browser requests never contain paths."""
import base64
from contextlib import closing, ExitStack
from io import BytesIO
import math
import json
from pathlib import Path, PurePosixPath
import re
import threading
import time

import evidence
import reader
import source_card

PDF_INPUT_LIMIT = 32_000_000
PAGE_LIMIT = 500
PREFIX = 'kpg1'
RENDER_LOCK = threading.Lock()  # PDFium calls are not thread safe.
FIGURE = re.compile(r'(?:\bfig(?:ure)?\.?\s*|图\s*)([sS]?\d+[a-zA-Z]?)', re.I)


class Refused(Exception):
    pass


def original_bytes(root, relative, expected=None, maximum=PDF_INPUT_LIMIT):
    if not isinstance(relative, str) or '\\' in relative or ':' in relative:
        raise Refused('PDF_ORIGINAL_UNAVAILABLE')
    path = PurePosixPath(relative)
    if path.is_absolute() or '..' in path.parts or not path.parts:
        raise Refused('PDF_ORIGINAL_UNAVAILABLE')
    root = Path(root)
    candidate = root.joinpath(*path.parts)
    try:
        if any(evidence.linked(p) for p in [candidate, *candidate.parents]):
            raise Refused('PDF_ORIGINAL_UNAVAILABLE')
        actual = candidate.resolve(strict=True)
        if not actual.is_file() or not actual.is_relative_to(root.resolve(strict=True)):
            raise Refused('PDF_ORIGINAL_UNAVAILABLE')
        with actual.open('rb') as stream:
            data = stream.read(maximum + 1)
    except OSError:
        raise Refused('PDF_ORIGINAL_UNAVAILABLE') from None
    if len(data) > maximum:
        raise Refused('PDF_ORIGINAL_UNAVAILABLE')
    if expected is not None and evidence.digest(data) != expected:
        raise Refused('PDF_ORIGINAL_CHANGED')
    return data


def attach(card, record, library, workspace, secret):
    location = card.get('location') or {}
    pdf_hash = record.get('pdfSHA256')
    if record.get('textSHA256') != card.get('sourceVersion'):
        return card
    sources = {entry['type'] for entry in record.get('contentSources', [])
               if location.get('startLine', 0) <= entry['endLine'] and location.get('endLine', 0) >= entry['startLine']}
    if sources:
        card['contentSources'] = sorted(sources)
    if not (library and library.get('sourceRoot') and workspace and card['status']['locationVerified']
            and location.get('pageSource') == 'page-map' and isinstance(pdf_hash, str)
            and (record.get('pageMapSource') or {}).get('pdfSHA256') == pdf_hash
            and library.get('sourceManifest', {}).get(record.get('sourceFile')) == pdf_hash):
        return card
    doc = record.get('documentId')
    first, last = location['pdfPage'], location['pdfPageEnd']
    if not doc or type(first) is not int or type(last) is not int or not 1 <= first <= last <= PAGE_LIMIT:
        return card
    labels = {m.casefold() for m in FIGURE.findall(card.get('excerpt') or '')}
    figures = [i for i, figure in enumerate(record.get('figureRegions', []))
               if figure.get('label') in labels and first <= figure.get('page', 0) <= last]
    # Exactly one matching region gives an unambiguous target. The token does not contain a path or geometry.
    region = record['figureRegions'][figures[0]] if len(figures) == 1 else None
    card['originalPageRef'] = reader._sign(secret, PREFIX, {
        'v': reader.PAYLOAD_VERSION, 'k': 'pdf', 'w': reader.workspace_fingerprint(workspace),
        'l': library['id'], 'p': doc, 's': card['sourceVersion'], 'pdf': pdf_hash,
        'first': first, 'last': last, 'figure': region_digest(region) if region else None,
    })
    return card


def region_digest(region):
    return evidence.digest(json.dumps(region, sort_keys=True).encode())


def decode(secret, token, workspace, page):
    try:
        value = reader._decode(secret, token, PREFIX, 'pdf')
    except (reader.ReadError, UnicodeError):
        raise Refused('PDF_REFERENCE_INVALID') from None
    if value['w'] != reader.workspace_fingerprint(workspace) or not value['first'] <= page <= value['last']:
        raise Refused('PDF_REFERENCE_INVALID')
    return value


def page_scale(width, height):
    if min(width, height) <= 0 or not all(map(math.isfinite, (width, height))):
        raise ValueError('invalid page dimensions')
    return min(2.5, 1600 / max(width, height))


def _page_signature(doc, index):
    with closing(doc[index]) as page:
        width, height = page.get_size()
        geometry = (round(width, 3), round(height, 3), page.get_rotation())
        with closing(page.render(scale=page_scale(width, height), draw_annots=False, may_draw_forms=False)) as bitmap:
            pixels = evidence.digest(bitmap.to_pil().tobytes())
        with closing(page.get_textpage()) as text:
            characters = ''.join(text.get_text_bounded().split())
        return geometry, pixels, characters


def compare_pages(original, returned, stop):
    """Verify the displayed page sequence when the official provider re-saves the PDF."""
    try:
        import pypdfium2 as pdfium
    except ImportError:
        return 'unverified'
    deadline = time.monotonic() + 30
    stack = ExitStack()
    try:
        with RENDER_LOCK:
            source = stack.enter_context(pdfium.PdfDocument(original))
            copy = stack.enter_context(pdfium.PdfDocument(returned))
            if len(source) != len(copy):
                return 'different'
            total = len(source)
        if not 1 <= total <= PAGE_LIMIT:
            return 'unverified'
        for index in range(total):
            if stop.is_set() or time.monotonic() >= deadline:
                return 'unverified'
            with RENDER_LOCK:
                if _page_signature(source, index) != _page_signature(copy, index):
                    return 'different'
        return 'matched'
    except (OSError, ValueError, RuntimeError, pdfium.PdfiumError):
        return 'unverified'
    finally:
        with RENDER_LOCK:
            stack.close()


def render(data, page_number, region=None):
    try:
        import pypdfium2 as pdfium
    except ImportError:
        raise Refused('PDF_RENDERER_UNAVAILABLE') from None
    with RENDER_LOCK:
        try:
            with pdfium.PdfDocument(data) as doc:
                with closing(doc[page_number - 1]) as page:
                    width, height = page.get_size()
                    scale = page_scale(width, height)
                    crop = (0, 0, 0, 0)
                    if region and page.get_rotation() == 0:
                        x0, y0, x1, y1 = region
                        crop = (width*x0/1000, height*(1000-y1)/1000,
                                width*(1000-x1)/1000, height*y0/1000)
                    with closing(page.render(scale=scale, crop=crop, draw_annots=False, may_draw_forms=False)) as bitmap:
                        buffer = BytesIO()
                        bitmap.to_pil().save(buffer, format='PNG')
                    return {'image': base64.b64encode(buffer.getvalue()).decode('ascii'), 'cropped': bool(any(crop)),
                            'page': page_number}
        except (IndexError, ValueError, RuntimeError, pdfium.PdfiumError):
            raise Refused('PDF_RENDER_FAILED') from None
