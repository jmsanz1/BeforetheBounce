"""Before the Bounce: spatial offensive-rebound analysis."""

from .data import build_choice_dataset, default_data_root
from .model import ReboundChoiceModel
from .optimize import OptimizationResult, optimize_offense

__all__ = [
    "OptimizationResult",
    "ReboundChoiceModel",
    "build_choice_dataset",
    "default_data_root",
    "optimize_offense",
]

