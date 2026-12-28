# 앱 아이콘을 다시 만들 때만 쓴다(macOS, Xcode의 Icon Composer 필요): uv run --with pillow scripts/icon.py
import subprocess, tempfile
from pathlib import Path
from PIL import Image

root = Path(__file__).parent.parent / 'assets'
ictool = '/Applications/Xcode.app/Contents/Applications/Icon Composer.app/Contents/Executables/ictool'
images = []
with tempfile.TemporaryDirectory() as tmp:
    def render(source, px):
        out = f'{tmp}/{px}.png'
        subprocess.run([ictool, root / 'icon' / source, '--export-image', '--output-file', out, '--platform', 'iOS', '--rendition', 'Default',
                        '--width', str(px), '--height', str(px), '--scale', '1'], check=True, capture_output=True)
        return Image.open(out).convert('RGBA')
    for px in (256, 128, 64, 48, 40, 32, 24, 20, 16):
        # 작은 크기에서는 손가락 마디가 뭉개져 얼굴을 키운 그림을 쓴다
        images.append(render('small.icon' if px <= 32 else 'large.icon', px))
    # Paseo 프로젝트 목록이 읽는 그림. 작게 보이고 32KB를 넘으면 무시된다
    render('small.icon', 128).save(root / 'icon.png', optimize=True)
images[0].save(root / 'icon.ico', sizes=[i.size for i in images], append_images=images[1:])
