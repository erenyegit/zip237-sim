// Dumps Zebra ZIP 237 subsidy values so an independent implementation can be
// compared against them. Read-only use of zebra-chain; prints CSV to stdout.
use zebra_chain::{
    amount::{Amount, NonNegative},
    block::Height,
    parameters::{
        subsidy::{
            additional_block_subsidy, block_subsidy_fraction_numerator,
            cumulative_scheduled_issuance, halving, nsm_fee_contribution,
            nsm_value_balance_change, scheduled_block_subsidy,
        },
        Network, NetworkUpgrade,
    },
    value_balance::ValueBalance,
};

const MAX_MONEY: u64 = 2_100_000_000_000_000;

struct Lcg(u64);
impl Lcg {
    fn next(&mut self) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        self.0 >> 11
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

fn nn(v: u64) -> Amount<NonNegative> {
    Amount::try_from(v).expect("valid amount")
}

fn main() {
    let nets = [
        ("mainnet", Network::Mainnet),
        ("testnet", Network::new_default_testnet()),
    ];
    for (name, net) in nets.iter() {
        let r = net.nsm_reissuance_height().expect("reissuance height").0;
        let nu7 = NetworkUpgrade::Nu7.activation_height(net).expect("nu7").0;
        let blossom = NetworkUpgrade::Blossom
            .activation_height(net)
            .expect("blossom")
            .0;
        println!(
            "meta,{name},{nu7},{blossom},{r},{}",
            u64::from(net.initial_nsm_value_balance())
        );

        let mut heights: Vec<u32> = vec![0, 1, 9_999, 10_000, 10_001, 19_999, 20_000, 20_001];
        for b in [blossom, nu7, r] {
            heights.extend([b - 1, b, b + 1]);
        }
        // Every height where Halving changes, up to 200M.
        let mut last = halving(Height(0), net);
        let mut h: u32 = 0;
        let step = 10_000;
        while h < 200_000_000 {
            let k = halving(Height(h + step), net);
            if k != last {
                let (mut lo, mut hi) = (h, h + step);
                while hi - lo > 1 {
                    let mid = (lo + hi) / 2;
                    if halving(Height(mid), net) == last {
                        lo = mid
                    } else {
                        hi = mid
                    }
                }
                heights.extend([hi - 1, hi, hi + 1]);
                last = k;
            }
            h += step;
        }
        let mut rng = Lcg(0x5eed_0237 ^ name.len() as u64);
        for _ in 0..5_000 {
            heights.push(rng.below(200_000_000) as u32);
        }
        for &h in &heights {
            let hh = Height(h);
            let sched = u64::from(scheduled_block_subsidy(hh, net).expect("subsidy"));
            println!(
                "h,{name},{h},{},{sched},{}",
                halving(hh, net),
                block_subsidy_fraction_numerator(hh, net)
            );
        }
        for &h in heights.iter().step_by(7) {
            if let Ok(c) = cumulative_scheduled_issuance(Height(h), net) {
                println!("cum,{name},{h},{}", u64::from(c));
            }
        }
        for i in 0..20_000u64 {
            let bal = match i {
                0 => 0,
                1 => MAX_MONEY,
                2 => 9_999_999_999,
                3 => 10_000_000_000,
                _ => rng.below(MAX_MONEY + 1),
            };
            let h = match i % 3 {
                0 => r - 1,
                1 => r,
                _ => r + rng.below(150_000_000) as u32,
            };
            let add = u64::from(additional_block_subsidy(Height(h), net, nn(bal)));
            println!("add,{name},{h},{bal},{add}");
        }
        for i in 0..5_000u64 {
            let fee = if i < 20 { i } else { rng.below(MAX_MONEY + 1) };
            let c = u64::from(nsm_fee_contribution(Height(nu7), net, nn(fee)));
            println!("fee,{name},{fee},{c}");
        }
    }

    // Block-by-block NSM value balance on Mainnet using Zebra's own change rule.
    let net = Network::Mainnet;
    let nu7 = NetworkUpgrade::Nu7.activation_height(&net).unwrap().0;
    let r = net.nsm_reissuance_height().unwrap().0;
    for fee_per_block in [0u64, 1_234_567] {
        let mut parent = ValueBalance::<NonNegative>::zero();
        let end = r + 3_000_000;
        let mut cum_add: u64 = 0;
        for h in nu7..=end {
            let before = parent.nsm_amount();
            let change =
                nsm_value_balance_change(Height(h), &net, parent, nn(fee_per_block)).expect("change");
            let new_nsm = nn(u64::try_from(i128::from(u64::from(before)) + i128::from(i64::from(change)))
                .expect("nonnegative balance"));
            let seed = if h == nu7 {
                u64::from(net.initial_nsm_value_balance())
            } else {
                0
            };
            let contributed = u64::from(nsm_fee_contribution(Height(h), &net, nn(fee_per_block)));
            cum_add += u64::from(before) + seed + contributed - u64::from(new_nsm);
            parent.set_nsm_amount(new_nsm);
            if h % 1_000_000 == 0 || h == r || h == r - 1 || h == end || h == nu7 {
                println!("chain,{fee_per_block},{h},{},{cum_add}", u64::from(new_nsm));
            }
        }
    }
}
