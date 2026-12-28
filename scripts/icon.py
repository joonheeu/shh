# 앱 아이콘을 다시 만들 때만 쓴다(macOS, Xcode의 Icon Composer 필요): uv run --with pillow scripts/icon.py
import subprocess, tempfile
from pathlib import Path
from PIL import Image

root = Path(__file__).parent.parent / 'assets'
ictool = '/Applications/Xcode.app/Contents/Applications/Icon Composer.app/Contents/Executables/ictool'
images = []
with tempfile.TemporaryDirectory() as tmp:
    for px in (256, 128, 64, 48, 40, 32, 24, 20, 16):
        # 작은 크기에서는 손가락 마디가 뭉개져 얼굴을 키운 그림을 쓴다
        source = root / 'icon' / ('small.icon' if px <= 32 else 'large.icon')
        out = f'{tmp}/{px}.png'
        subprocess.run([ictool, source, '--export-image', '--output-file', out, '--platform', 'iOS', '--rendition', 'Default',
                        '--width', str(px), '--height', str(px), '--scale', '1'], check=True, capture_output=True)
        images.append(Image.open(out).convert('RGBA'))
images[0].save(root / 'icon.ico', sizes=[i.size for i in images], append_images=images[1:])
