import base64
import io

import numpy as np
import torch
import torch.nn.functional as functional
from PIL import Image

from app.models.classification_model import SeverityClassifier


def _jet(values: np.ndarray) -> np.ndarray:
    red = np.clip(1.5 - np.abs(4 * values - 3), 0, 1)
    green = np.clip(1.5 - np.abs(4 * values - 2), 0, 1)
    blue = np.clip(1.5 - np.abs(4 * values - 1), 0, 1)
    return np.stack([red, green, blue], axis=-1)


def _compute_cam(classifier: SeverityClassifier, tensor: torch.Tensor) -> np.ndarray:
    captured: dict[str, torch.Tensor] = {}

    def capture_activations(module, inputs, output):
        captured["activations"] = output

    handle = classifier.backbone_module().register_forward_hook(capture_activations)
    try:
        with classifier.lock, torch.enable_grad():
            classifier.model.eval()
            logits = classifier.model(tensor.to(classifier.device))
            target = int(logits.argmax(dim=1).item())
            activations = captured["activations"]
            gradients = torch.autograd.grad(logits[0, target], activations)[0]
    finally:
        handle.remove()

    weights = gradients.mean(dim=(2, 3), keepdim=True)
    cam = torch.relu((weights * activations).sum(dim=1, keepdim=True))
    cam = functional.interpolate(
        cam,
        size=(classifier.image_size, classifier.image_size),
        mode="bilinear",
        align_corners=False,
    )
    array = cam.squeeze().detach().cpu().numpy()
    return (array - array.min()) / (array.max() - array.min() + 1e-8)


def gradcam_overlay_png_base64(
    classifier: SeverityClassifier,
    image: Image.Image,
    max_side: int,
) -> str:
    tensor, info = classifier.preprocess(image)
    cam = _compute_cam(classifier, tensor)
    cam = cam[
        info.offset_y : info.offset_y + info.new_height,
        info.offset_x : info.offset_x + info.new_width,
    ]

    width, height = image.size
    scale = min(1.0, max_side / max(width, height))
    output_size = (max(1, round(width * scale)), max(1, round(height * scale)))
    base = np.asarray(image.resize(output_size, Image.Resampling.BICUBIC), dtype=np.float32)
    cam_image = Image.fromarray((cam * 255).astype(np.uint8)).resize(
        output_size, Image.Resampling.BILINEAR
    )
    heatmap = _jet(np.asarray(cam_image, dtype=np.float32) / 255.0) * 255.0
    blended = np.clip(0.5 * base + 0.5 * heatmap, 0, 255).astype(np.uint8)

    output = io.BytesIO()
    Image.fromarray(blended).save(output, format="PNG")
    return base64.b64encode(output.getvalue()).decode("ascii")
