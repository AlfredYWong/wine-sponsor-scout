"""Pull a JSON value out of model output that may contain prose, fences or leaked reasoning."""
import json, re


def last_json(text):
    """Return the last top-level balanced JSON object or array in text, or None."""
    if not text:
        return None
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.S)
    best, i = None, 0
    while i < len(text):
        ch = text[i]
        if ch not in "{[":
            i += 1
            continue
        depth, in_str, esc, end = 0, False, False, None
        for j in range(i, len(text)):
            c = text[j]
            if in_str:
                if esc: esc = False
                elif c == "\\": esc = True
                elif c == '"': in_str = False
                continue
            if c == '"': in_str = True
            elif c in "{[": depth += 1
            elif c in "}]":
                depth -= 1
                if depth == 0:
                    end = j
                    break
        if end is None:
            i += 1
            continue
        try:
            best = json.loads(text[i:end + 1])
            i = end + 1          # skip past this value: inner objects are not separate answers
        except ValueError:
            i += 1
    return best
