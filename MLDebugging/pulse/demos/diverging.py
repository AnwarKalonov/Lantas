"""Pulse demo: a run that diverges because the learning rate is far too high.

Same model as healthy.py, trained on four well-separated blobs, but plain
gradient descent with lr = 2.4 overshoots on every step: the loss explodes,
the gradients blow up and the loss becomes NaN. Pulse flags the spikes and the
exploding gradients while it is happening, mllint flags the learning rate, and
`pulse fix` proposes a safe value (0.05) you can apply and verify.

Run it:   pulse run diverging.py
Fix it:   pulse fix --apply && pulse verify
"""
import time

import numpy as np

STEPS = 470
STEP_DELAY = 0.015
LR = 2.4                # BUG: far above the stable range for this network (try 0.05)
SEED = 0

CENTERS = [(-2.5, -2.5), (2.5, -2.5), (-2.5, 2.5), (2.5, 2.5)]
CLASS_STD = 1.3
PER_CLASS = 120


def make_data(seed=SEED, per_class=PER_CLASS):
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
    """2 -> 24 (ReLU) -> 4 with softmax cross-entropy and manual gradients."""

    def __init__(self, n_in=2, n_hidden=24, n_out=len(CENTERS), seed=SEED):
        rng = np.random.default_rng(seed + 1)
        self.W1 = rng.normal(0.0, np.sqrt(2.0 / n_in), (n_in, n_hidden))
        self.b1 = np.zeros(n_hidden)
        self.W2 = rng.normal(0.0, np.sqrt(1.0 / n_hidden), (n_hidden, n_out))
        self.b2 = np.zeros(n_out)

    def forward(self, X):
        z1 = X @ self.W1 + self.b1
        h = np.maximum(z1, 0.0)
        logits = h @ self.W2 + self.b2
        return logits, h

    def loss_and_grads(self, X, y):
        logits, h = self.forward(X)
        n = X.shape[0]
        with np.errstate(over="ignore", invalid="ignore"):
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
    with np.errstate(over="ignore", invalid="ignore"):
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
        with np.errstate(over="ignore", invalid="ignore"):
            grad_norm = float(np.sqrt(sum(float((g * g).sum()) for g in grads)))
        model.step(grads, lr)

        if step % 10 == 0:
            val_logits, _ = model.forward(X_val)
            val_loss = cross_entropy(val_logits, y_val)
            val_acc = accuracy(val_logits, y_val)

        if STEP_DELAY:
            time.sleep(STEP_DELAY)

    print(f"done: loss {loss:.4f}  val_loss {val_loss:.4f}  val_acc {val_acc:.3f}")


if __name__ == "__main__":
    main()
