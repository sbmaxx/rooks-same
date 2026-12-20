use napi_derive::napi;

#[napi(object)]
#[derive(Clone, Copy)]
pub struct Rect {
    pub left: u32,
    pub top: u32,
    pub right: u32,
    pub bottom: u32,
}

impl Rect {
    pub fn point(x: u32, y: u32) -> Self {
        Self {
            left: x,
            top: y,
            right: x,
            bottom: y,
        }
    }

    pub fn include(&mut self, other: Self) {
        self.left = self.left.min(other.left);
        self.right = self.right.max(other.right);
        self.top = self.top.min(other.top);
        self.bottom = self.bottom.max(other.bottom);
    }

    fn overlaps(&self, other: &Self) -> bool {
        self.left <= other.right
            && other.left <= self.right
            && self.top <= other.bottom
            && other.top <= self.bottom
    }
}

#[derive(Default)]
pub struct Clusters {
    regions: Vec<Rect>,
    active: Vec<usize>,
    last_row: Option<u32>,
}

impl Clusters {
    // Points arrive in row order. Match the first existing cluster within radius.
    pub fn add(&mut self, x: u32, y: u32, radius: u32) {
        if self.last_row != Some(y) {
            self.last_row = Some(y);
            self.active
                .retain(|&i| self.regions[i].bottom.saturating_add(radius) >= y);
        }
        let point = Rect::point(x, y);
        for &i in &self.active {
            let region = &mut self.regions[i];
            if region.left.saturating_sub(radius) <= x && x <= region.right.saturating_add(radius) {
                region.include(point);
                return;
            }
        }
        self.active.push(self.regions.len());
        self.regions.push(point);
    }

    pub fn finish(self) -> Vec<Rect> {
        // Join connected components of the original rectangles. Merging their
        // enclosing boxes during the scan would also connect unrelated islands.
        fn root(parents: &mut [usize], mut i: usize) -> usize {
            while parents[i] != i {
                parents[i] = parents[parents[i]];
                i = parents[i];
            }
            i
        }
        let mut parents: Vec<_> = (0..self.regions.len()).collect();
        for (i, a) in self.regions.iter().enumerate() {
            for (j, b) in self.regions.iter().enumerate().skip(i + 1) {
                if b.top > a.bottom {
                    break;
                }
                if a.overlaps(b) {
                    let x = root(&mut parents, i);
                    let y = root(&mut parents, j);
                    parents[x.max(y)] = x.min(y);
                }
            }
        }
        let mut result = self.regions;
        let mut merged = Vec::new();
        for i in 0..result.len() {
            let group = root(&mut parents, i);
            let area = result[i];
            result[group].include(area);
            if i == group {
                merged.push(i);
            }
        }
        merged.into_iter().map(|i| result[i]).collect()
    }
}
