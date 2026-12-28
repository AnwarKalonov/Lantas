"""A deliberately buggy PyTorch training script, for the Pulse linter.

This file is lint-only material. Do not run it: it needs a dataset that does
not exist here. Point the linter at it to see the rules fire:

    pulse lint examples/torch_bugs.py
    pulse code examples/torch_bugs.py
    pulse lint examples/torch_bugs.py --fix     # applies the safe rewrites

It packs the classic mistakes into one short script:

  * softmax before CrossEntropyLoss        (double normalisation, dead gradients)
  * zero_grad() after step()               (gradients accumulate for one step)
  * scheduler.step() before optimizer.step()  (the first update uses the new LR)
  * LR = 3.0 for Adam                      (far too high; expect divergence)
  * validation loop without torch.no_grad()  (keeps the graph, wastes memory)
  * model.eval() but never model.train()     (training stays in eval mode)
  * logits.argmax(dim=0)                   (reduces over the batch, not classes)
  * losses.append(loss)                    (pins the autograd graph in memory)
  * DataLoader(shuffle=False)              (the same batch order every epoch)
"""
import torch
import torch.nn as nn
import torch.nn.functional as F
from torch.utils.data import DataLoader

LR = 3.0
EPOCHS = 5
device = "cuda" if torch.cuda.is_available() else "cpu"

model = nn.Sequential(nn.Linear(784, 128), nn.ReLU(), nn.Linear(128, 10)).to(device)
optimizer = torch.optim.Adam(model.parameters(), lr=LR)
scheduler = torch.optim.lr_scheduler.StepLR(optimizer, step_size=10, gamma=0.5)
criterion = nn.CrossEntropyLoss()

# BUG: training data is never shuffled, so every epoch repeats the same batch order.
train_loader = DataLoader(dataset, batch_size=64, shuffle=False)  # noqa: F821
val_loader = DataLoader(val_dataset, batch_size=256)  # noqa: F821

losses = []


def validate(model, loader):
    """BUG: no torch.no_grad() around the forward passes, and .eval() is never undone."""
    model.eval()
    total = 0
    correct = 0
    for x, y in loader:
        x, y = x.to(device), y.to(device)
        logits = model(x)
        preds = logits.argmax(dim=0)  # BUG: dim=0 is the batch; classes are dim=1
        correct += (preds == y).sum().item()
        total += y.size(0)
    return correct / max(1, total)


def train():
    for epoch in range(EPOCHS):
        # BUG: model.train() is missing; after validate() the model stays in eval mode.
        for x, y in train_loader:
            x, y = x.to(device), y.to(device)
            logits = model(x)
            probs = F.softmax(logits, dim=1)  # BUG: CrossEntropyLoss wants raw logits
            loss = criterion(probs, y)
            loss.backward()
            scheduler.step()  # BUG: runs before optimizer.step()
            optimizer.step()
            optimizer.zero_grad()  # BUG: should come before backward()
            losses.append(loss)  # BUG: keeps the graph alive; use loss.item()
        print(f"epoch {epoch}  loss {loss.item():.4f}  val_acc {validate(model, val_loader):.3f}")


if __name__ == "__main__":
    train()
