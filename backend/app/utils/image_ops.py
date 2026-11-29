import io
from typing import Tuple
from PIL import Image, ImageOps, UnidentifiedImageError
import numpy as np


class InvalidImageError(ValueError):
    pass


def decode_image_bytes(
    image_bytes: bytes,
    max_pixels: int = 60_000_000,
) -> Tuple[Image.Image, int, int]:
    """
    Decode supported image formats, apply EXIF orientation, and return RGB pixels.

    Image data is kept in memory and dimensions are checked before full decoding.
    """
    try:
        with Image.open(io.BytesIO(image_bytes)) as source:
            if source.format not in {"JPEG", "PNG", "WEBP"}:
                raise InvalidImageError("Image format must be JPEG, PNG, or WEBP.")
            if source.width * source.height > max_pixels:
                raise InvalidImageError("Image resolution is too large.")
            source.load()
            image = ImageOps.exif_transpose(source).convert("RGB")
    except InvalidImageError:
        raise
    except (
        UnidentifiedImageError,
        OSError,
        ValueError,
        Image.DecompressionBombError,
    ) as exc:
        raise InvalidImageError("File is not a valid image.") from exc

    return image, image.width, image.height


def image_to_numpy(image: Image.Image) -> np.ndarray:
    """Converts PIL Image to NumPy array for inference engine."""
    return np.array(image)

