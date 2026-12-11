"""Find the foreground Desktop composer, using local pixels only."""
import io,json,os,re,struct,subprocess,time
from pathlib import Path
from PIL import Image,ImageChops,ImageFilter

def screenshot(w):
    raw=subprocess.check_output([str(Path(__file__).with_name('capture')),w],timeout=3,stderr=subprocess.DEVNULL)
    return Image.open(io.BytesIO(raw)).convert('RGB')

def bounds(im):
    # A rounded composer has two long horizontal edges with nearly identical spans.
    g=im.convert('L'); w,h=g.size
    diff=ImageChops.difference(g.crop((0,1,w,h)),g.crop((0,0,w,h-1))).point(lambda v:255 if v>=5 else 0)
    import re
    spans=[]
    for y in range(h-2,int(h*.3),-1):
        for m in re.finditer(b'\xff{180,}',diff.crop((0,y,w,y+1)).tobytes()):
            l,r=m.span()
            if 0<l and w*.24<r-l<w*.95:spans.append((l,r,y+1))
    for l,r,b in spans:
        for x,z,t in spans:
            if 58<=b-t<=h*.45 and max(abs(l-x),abs(r-z))<=9 and b<h-3:
                # Composer toolbar includes the round send/mic button on its right.
                return l-9,t,r+9,b

def has_composer_toolbar(im, box):
    import re
    left, top, right, bottom = box
    toolbar = im.crop((left, max(top, bottom - 52), right, bottom))
    buf = io.BytesIO()
    toolbar.resize((toolbar.width * 2, toolbar.height * 2)).save(buf, 'PNG')
    text = subprocess.check_output(['tesseract', 'stdin', 'stdout', '--psm', '11'],
                                  input=buf.getvalue(), stderr=subprocess.DEVNULL, timeout=3).decode()
    return bool(re.search(r'full\s*access|default\s*permissions|gpt\s*[-–]?\s*\d', text, re.I))

def thread_effort(im):
    header=im.crop((0,0,im.width,110)).resize((im.width*2,220))
    buf=io.BytesIO(); header.save(buf,'PNG')
    txt=subprocess.check_output(['tesseract','stdin','stdout','--psm','11'],input=buf.getvalue(),stderr=subprocess.DEVNULL,timeout=3).decode()
    norm=lambda s:' '.join(__import__('re').findall(r'\w+',s.casefold().replace('l','i')))
    names={norm(s) for s in txt.splitlines() if s.strip()}
    index={}
    for line in (Path.home()/'.codex/session_index.jsonl').read_text().splitlines():
        rec=json.loads(line); index[rec['id']]=norm(rec['thread_name'])
    directory = Path(os.environ['XDG_RUNTIME_DIR']) / 'codex-desktop-auto-effort'
    return matching_effort(names, index, directory)


def matching_effort(names, index, directory):
    titles = (names & set(index.values())) - {''}
    if len(titles) != 1:
        return None
    files = [directory / key for key, title in index.items()
             if title in titles and re.fullmatch('[0-9a-f-]{36}', key)
             and (directory / key).is_file()]
    if len(files) == 1:
        return files[0].read_text().strip()

if __name__=='__main__':
    state=Path(os.environ['XDG_RUNTIME_DIR'])/'codex-composer-layout'
    while True:
        value=''
        try:
            w=subprocess.check_output(['xdotool','getactivewindow'],text=True,timeout=2).strip()
            cl=subprocess.check_output(['xprop','-id',w,'WM_CLASS'],text=True,timeout=2)
            if '"chatgpt"' not in cl.lower():
                mapped=subprocess.run(['xdotool','search','--onlyvisible','--class','^chatgpt$'],
                                      capture_output=True,text=True,timeout=2).stdout.split()
                w=mapped[0] if len(mapped)==1 else ''
            if w:
                im=screenshot(w); box=bounds(im)
                if box and has_composer_toolbar(im, box):
                    effort=thread_effort(im) or 'pending'
                    value=' '.join(map(str,(w,*box,effort)))
        except (OSError,ValueError,KeyError,subprocess.SubprocessError): pass
        tmp=state.with_suffix('.tmp'); tmp.write_text(value); tmp.replace(state)
        time.sleep(1)
