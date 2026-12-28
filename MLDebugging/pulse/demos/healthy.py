"""Pulse demo: a healthy training run.

A small 2-layer MLP trained by hand-written backprop on a 5-class problem that
is learnable but not trivial. Everything is wired correctly: the loss falls,
validation follows it, accuracy climbs past 95%, and Pulse reports zero findings.

Run it:   pulse run healthy.py
"""
import time

import numpy as np

STEPS = 600
STEP_DELAY = 0.006      # simulated per-step compute so Pulse can watch live; 0 trains flat out
LR = 0.2                # learning rate for plain gradient descent
SEED = 0

# Five Gaussian blobs in 2-D: four corners and the centre.
CENTERS = [(-2.2, -2.2), (2.2, -2.2), (-2.2, 2.2), (2.2, 2.2), (0.0, 0.0)]
CLASS_STD = 0.8
PER_CLASS = 100


def make_data(seed=SEED, per_class=PER_CLASS):
    """Returns train and validation sets: X (n, 2) float64, y (n,) int64."""
    rng = np.random.default_rng(seed)
    xs, ys = [], []
    for label, center in enumerate(CENTERS):
        xs.append(np.array(center) + rng.normal(0.0, CLASS_STD, size=(per_class, 2)))
        ys.append(np.full(per_class, label))
    X = np.concatenate(xs).astype(np.float64)
    y = np.concatenate(ys).astype(np.int64)
    order = rng.permutation(len(y))
    X, y = X[order], y[order]
    split = int(len(y) * 0.75)
    return X[:split], y[:split], X[split:], y[split:]


class MLP:
    """2 -> 24 (ReLU) -> 5 with softmax cross-entropy and manual gradients."""

    def __init__(self, n_in=2, n_hidden=24, n_out=len(CENTERS), seed=SEED):
        rng = np.random.default_rng(seed + 1)
        self.W1 = rng.normal(0.0, np.sqrt(2.0 / n_in), (n_in, n_hidden))
        self.b1 = np.zeros(n_hidden)
        self.W2 = rng.normal(0.0, np.sqrt(1.0 / n_hidden), (n_hidden, n_out))
        self.b2 = np.zeros(n_out)

    def forward(self, X):
        z1 = X @ self.W1 + self.b1
        h = np.maximum(z1, 0.0)          # ReLU
        logits = h @ self.W2 + self.b2
        return logits, h

    def loss_and_grads(self, X, y):
        logits, h = self.forward(X)
        n = X.shape[0]
        shifted = logits - logits.max(axis=1, keepdims=True)
        log_probs = shifted - np.log(np.exp(shifted).sum(axis=1, keepdims=True))
        loss = float(-log_probs[np.arange(n), y].mean())
        probs = np.exp(log_probs)
        dlogits = probs
        dlogits[np.arange(n), y] -= 1.0
        dlogits /= n
        gW2 = h.T @ dlogits
        gb2 = dlogits.sum(axis=0)
        dh = dlogits @ self.W2.T
        dz1 = dh * (h > 0)
        gW1 = X.T @ dz1
        gb1 = dz1.sum(axis=0)
        return loss, [gW1, gb1, gW2, gb2]

    def step(self, grads, lr):
        for param, grad in zip((self.W1, self.b1, self.W2, self.b2), grads):
            param -= lr * grad


def cross_entropy(logits, y):
    shifted = logits - logits.max(axis=1, keepdims=True)
    log_probs = shifted - np.log(np.exp(shifted).sum(axis=1, keepdims=True))
    return float(-log_probs[np.arange(len(y)), y].mean())


def accuracy(logits, y):
    return float((logits.argmax(axis=1) == y).mean())


def main():
    X_train, y_train, X_val, y_val = make_data()
    model = MLP()
    lr = LR

    for step in range(1, STEPS + 1):
        loss, grads = model.loss_and_grads(X_train, y_train)
        grad_norm = float(np.sqrt(sum(float((g * g).sum()) for g in grads)))
        model.step(grads, lr)

        if step % 10 == 0:
            val_logits, _ = model.forward(X_val)
            val_loss = cross_entropy(val_logits, y_val)
            val_acc = accuracy(val_logits, y_val)
            train_logits, _ = model.forward(X_train)
            acc = accuracy(train_logits, y_train)

        if STEP_DELAY:
            time.sleep(STEP_DELAY)

    print(f"done: loss {loss:.4f}  val_loss {val_loss:.4f}  train_acc {acc:.3f}  val_acc {val_acc:.3f}")


if __name__ == "__main__":
    main()
