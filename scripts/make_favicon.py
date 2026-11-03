"""Gera favicon.ico (32+16px) e favicon a partir de icon-192.png existente."""
from PIL import Image

src = Image.open("/home/z/my-project/public/icons/icon-192.png").convert("RGBA")

# favicon.ico com tamanhos padronizados
sizes = [(16, 16), (32, 32), (48, 48)]
frames = [src.resize(s, Image.LANCZOS) for s in sizes]
frames[1].save(
    "/home/z/my-project/src/app/favicon.ico",
    format="ICO",
    sizes=sizes,
    append_images=[frames[0], frames[2]],
)

# PNG 32 para public (fallback)
src.resize((32, 32), Image.LANCZOS).save("/home/z/my-project/public/favicon-32.png")
print("favicon.ico criado:", end=" ")
import os
print(os.path.getsize("/home/z/my-project/src/app/favicon.ico"), "bytes")
