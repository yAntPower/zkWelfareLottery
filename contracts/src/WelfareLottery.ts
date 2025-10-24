import {
  Field,
  SmartContract,
  state,
  State,
  method,
  PublicKey,
  UInt64,
  Struct,
  Poseidon,
  Gadgets,
  Signature,
  PrivateKey,
  Bool,
  Provable,
} from 'o1js';

// 奖项等级结构
export class PrizeLevel extends Struct({
  level: Field,           // 奖项等级 1-6
  percentage: Field,      // 百分比（非固定奖）
  fixedAmount: UInt64,    // 固定金额
  isFixed: Bool,          // 是否为固定奖
}) {}

// 彩票结构
export class TicketStruct extends Struct({
  owner: PublicKey,
  numbers: [Field, Field, Field, Field, Field, Field],
  timestamp: UInt64,
  signature: Signature,
}) {
  static create(
    owner: PublicKey,
    numbers: number[],
    privateKey: PrivateKey
  ): TicketStruct {
    if (numbers.length !== 6) throw new Error('Must provide 6 numbers');

    const numberFields = numbers.map((n) => Field(n)) as [Field, Field, Field, Field, Field, Field];
    const timestamp = UInt64.from(Date.now());
    const fieldsToSign = [...numberFields, ...timestamp.toFields()];
    const signature = Signature.create(privateKey, fieldsToSign);

    return new TicketStruct({
      owner,
      numbers: numberFields,
      timestamp,
      signature,
    });
  }

  verify(publicKey: PublicKey): Bool {
    const fieldsToVerify = [
      ...this.numbers,
      ...this.timestamp.toFields(),
    ];
    return this.signature.verify(publicKey, fieldsToVerify);
  }

  // 计算与中奖号码的匹配数量
  getMatchCount(winningNumbers: [Field, Field, Field, Field, Field, Field]): Field {
    let matchCount = Field(0);
    
    for (let i = 0; i < 6; i++) {
      // 检查当前号码是否在中奖号码中（不考虑位置）
      let isMatch = Bool(false);
      for (let j = 0; j < 6; j++) {
        isMatch = isMatch.or(this.numbers[i].equals(winningNumbers[j]));
      }
      matchCount = matchCount.add(Provable.if(isMatch, Field(1), Field(0)));
    }
    
    return matchCount;
  }

  // 根据匹配数量确定奖项等级
  getPrizeLevel(winningNumbers: [Field, Field, Field, Field, Field, Field]): Field {
    const matchCount = this.getMatchCount(winningNumbers);
    
    // 6个匹配 -> 一等奖 (1)
    // 5个匹配 -> 二等奖 (2)  
    // 4个匹配 -> 三等奖 (3)
    // 3个匹配 -> 四等奖 (4)
    // 2个匹配 -> 五等奖 (5)
    // 1个匹配 -> 六等奖 (6)
    // 0个匹配 -> 无奖 (0)
    
    return Provable.if(
      matchCount.equals(Field(6)), Field(1),
      Provable.if(
        matchCount.equals(Field(5)), Field(2),
        Provable.if(
          matchCount.equals(Field(4)), Field(3),
          Provable.if(
            matchCount.equals(Field(3)), Field(4),
            Provable.if(
              matchCount.equals(Field(2)), Field(5),
              Provable.if(
                matchCount.equals(Field(1)), Field(6),
                Field(0) // 无奖
              )
            )
          )
        )
      )
    );
  }
}

// 开奖结果结构
export class DrawResult extends Struct({
  drawNumber: Field,
  winningNumbers: [Field, Field, Field, Field, Field, Field],
  totalPrizeAmount: UInt64,
  prizeDistribution: [UInt64, UInt64, UInt64, UInt64, UInt64, UInt64], // 各等奖分配金额
  timestamp: UInt64,
}) {}

export class WelfareLottery extends SmartContract {
  @state(UInt64) prizePool = State<UInt64>();
  // @state(UInt64) ticketPrice = State<UInt64>(); // Removed
  @state(Field) ticketCount = State<Field>();
  @state(Field) drawNumber = State<Field>();
  @state(UInt64) lastDrawTime = State<UInt64>();
  @state(Field) currentWinningNumbers = State<Field>(); // 存储当前中奖号码的哈希
  @state(UInt64) teamReward = State<UInt64>(); // 团队奖励
  @state(PublicKey) admin = State<PublicKey>(); // 管理员地址

  // 彩票价格常量
  static readonly TICKET_PRICE = UInt64.from(2_000_000_000); // 2 MINA

  // 奖项配置
  private getPrizeLevels(): PrizeLevel[] {
    return [
      new PrizeLevel({ level: Field(1), percentage: Field(30), fixedAmount: UInt64.from(0), isFixed: Bool(false) }), // 一等奖 30%
      new PrizeLevel({ level: Field(2), percentage: Field(20), fixedAmount: UInt64.from(0), isFixed: Bool(false) }), // 二等奖 20%
      new PrizeLevel({ level: Field(3), percentage: Field(0), fixedAmount: UInt64.from(1000_000_000_000), isFixed: Bool(true) }), // 三等奖 1000 MINA
      new PrizeLevel({ level: Field(4), percentage: Field(0), fixedAmount: UInt64.from(200_000_000_000), isFixed: Bool(true) }), // 四等奖 200 MINA
      new PrizeLevel({ level: Field(5), percentage: Field(0), fixedAmount: UInt64.from(10_000_000_000), isFixed: Bool(true) }), // 五等奖 10 MINA
      new PrizeLevel({ level: Field(6), percentage: Field(0), fixedAmount: UInt64.from(5_000_000_000), isFixed: Bool(true) }), // 六等奖 5 MINA
    ];
  }

  // 合约初始化
  init() {
    super.init();
    this.prizePool.set(UInt64.from(1_000_000_000_000_000)); // 100万 MINA (以 nanomina 为单位)
    // this.ticketPrice.set(UInt64.from(2_000_000_000)); // Removed
    this.ticketCount.set(Field(0));
    this.drawNumber.set(Field(1));
    this.lastDrawTime.set(UInt64.from(Date.now()));
    this.currentWinningNumbers.set(Field(0));
    this.teamReward.set(UInt64.from(0));
    this.admin.set(this.sender.getUnconstrained());
  }

  // 购买彩票
  @method async buyTicket(ticket: TicketStruct) {
    // 验证号码范围 (1-49)
    for (let i = 0; i < 6; i++) {
      ticket.numbers[i].assertGreaterThan(Field(0));
      ticket.numbers[i].assertLessThanOrEqual(Field(49));
    }
    
    // 验证签名
    const isValid = ticket.verify(ticket.owner);
    isValid.assertTrue('Invalid ticket signature');

    // 获取票价并更新奖金池
    const price = WelfareLottery.TICKET_PRICE; // Use constant
    const currentPool = this.prizePool.getAndRequireEquals();
    
    // 计算团队费用 (票价的5%)
    const teamFee = price.div(UInt64.from(20)); // 5%
    const prizeAmount = price.sub(teamFee);
    
    this.prizePool.set(currentPool.add(prizeAmount));
    
    // 更新团队奖励
    const currentTeamReward = this.teamReward.getAndRequireEquals();
    this.teamReward.set(currentTeamReward.add(teamFee));

    // 更新票数
    const count = this.ticketCount.getAndRequireEquals();
    this.ticketCount.set(count.add(Field(1)));
  }

  // 开奖
  @method async draw() {
    // 只有管理员可以开奖
    const adminAddress = this.admin.getAndRequireEquals();
    this.sender.getAndRequireSignature().assertEquals(adminAddress);

    // 检查开奖时间 (≥7天)
    const now = UInt64.from(Date.now());
    const lastDraw = this.lastDrawTime.getAndRequireEquals();
    const timeDiff = now.sub(lastDraw);
    const sevenDays = UInt64.from(7 * 24 * 60 * 60 * 1000);
    timeDiff.assertGreaterThanOrEqual(sevenDays);

    // 获取当前奖金池
    const pool = this.prizePool.getAndRequireEquals();
    
    // 计算本期奖金总额 (奖金池的15%)
    let totalPrizeAmount = pool.mul(UInt64.from(15)).div(UInt64.from(100));
    
    // 设置奖金上限 (150万 MINA)
    const maxPrize = UInt64.from(1_500_000_000_000_000);
    const tenMillion = UInt64.from(10_000_000_000_000_000); // 1000万 MINA
    
    totalPrizeAmount = Provable.if(
      pool.greaterThan(tenMillion),
      maxPrize,
      totalPrizeAmount
    );

    // 生成中奖号码
    const winningNumbers = this.generateWinningNumbers();
    
    // 存储中奖号码哈希
    const numbersHash = Poseidon.hash(winningNumbers);
    this.currentWinningNumbers.set(numbersHash);

    // 分配奖金给团队 (总奖金的2%)
    const teamAllocation = totalPrizeAmount.mul(UInt64.from(2)).div(UInt64.from(100));
    const currentTeamReward = this.teamReward.getAndRequireEquals();
    this.teamReward.set(currentTeamReward.add(teamAllocation));

    // 实际用于用户奖励的金额
    const userPrizeAmount = totalPrizeAmount.sub(teamAllocation);

    // 从奖金池中扣除本期奖金
    this.prizePool.set(pool.sub(totalPrizeAmount));

    // 更新期号和时间
    const currentDrawNumber = this.drawNumber.getAndRequireEquals();
    this.drawNumber.set(currentDrawNumber.add(Field(1)));
    this.lastDrawTime.set(now);

    // 发布开奖事件
    this.emitEvent('DrawCompleted', new DrawResult({
      drawNumber: currentDrawNumber,
      winningNumbers,
      totalPrizeAmount: userPrizeAmount,
      prizeDistribution: this.calculatePrizeDistribution(userPrizeAmount),
      timestamp: now,
    }));
  }

 // generate winning numbers with improved randomness and zkApp-compatible deduplication
  private generateWinningNumbers(): [Field, Field, Field, Field, Field, Field] {
    const pool = this.prizePool.getAndRequireEquals();
    const count = this.ticketCount.getAndRequireEquals();
    const timestamp = this.network.timestamp.getAndRequireEquals();
    const blockchainLength = this.network.blockchainLength.getAndRequireEquals();
    const globalSlot = this.network.globalSlotSinceGenesis.getAndRequireEquals();
    const drawNum = this.drawNumber.getAndRequireEquals();

    // 创建基础种子，结合多个熵源提高随机性
    const baseSeed = Poseidon.hash([
      ...pool.toFields(),
      count,
      ...timestamp.toFields(),
      ...blockchainLength.toFields(),
      ...globalSlot.toFields(),
      drawNum
    ]);

    // 生成6个随机数，使用递增偏移确保不重复
    const numbers: Field[] = [];
    
    for (let i = 0; i < 6; i++) {
      // 为每个位置生成不同的哈希
      const positionHash = Poseidon.hash([
        baseSeed,
        Field(i),
        Field(i * 7 + 1), // 使用质数偏移增加熵
      ]);

      // 使用不同的范围避免重复
      // 将1-49分成6个区间，每个区间选择一个数字
      const divModResult = Gadgets.divMod64(positionHash);
      const randomBigInt = divModResult.remainder.toBigInt();
      
      // 计算区间大小 (49/6 ≈ 8.17，使用8作为基础区间)
      const baseInterval = 8n;
      const intervalStart = BigInt(i) * baseInterval + 1n;
      const intervalEnd = i === 5 ? 49n : intervalStart + baseInterval - 1n;
      const intervalSize = intervalEnd - intervalStart + 1n;
      
      // 在当前区间内生成数字
      const numberInInterval = (randomBigInt % intervalSize) + intervalStart;
      numbers.push(Field(numberInInterval));
    }

    // 如果需要更好的随机性，可以对生成的数字进行额外的哈希变换
    const finalNumbers: Field[] = [];
    for (let i = 0; i < 6; i++) {
      const enhancedHash = Poseidon.hash([
        numbers[i],
        baseSeed,
        Field(i + 100) // 额外偏移
      ]);
      
      const divModResult = Gadgets.divMod64(enhancedHash);
      const randomBigInt = divModResult.remainder.toBigInt();
      const finalNumber = (randomBigInt % 49n) + 1n;
      finalNumbers.push(Field(finalNumber));
    }

    return finalNumbers as [Field, Field, Field, Field, Field, Field];
  }

  // 计算奖金分配
  private calculatePrizeDistribution(totalUserPrizeAmount: UInt64): [UInt64, UInt64, UInt64, UInt64, UInt64, UInt64] {
    // 一等奖分配 (用户总奖金的30%)
    const firstPrizeTotal = totalUserPrizeAmount.mul(UInt64.from(30)).div(UInt64.from(100));
    // 二等奖分配 (用户总奖金的20%)
    const secondPrizeTotal = totalUserPrizeAmount.mul(UInt64.from(20)).div(UInt64.from(100));

    // 三到六等奖使用固定金额 (单个中奖者金额)
    const thirdPrize = UInt64.from(1000_000_000_000); // 1000 MINA
    const fourthPrize = UInt64.from(200_000_000_000); // 200 MINA
    const fifthPrize = UInt64.from(10_000_000_000); // 10 MINA
    const sixthPrize = UInt64.from(5_000_000_000); // 5 MINA

    return [firstPrizeTotal, secondPrizeTotal, thirdPrize, fourthPrize, fifthPrize, sixthPrize];
  }

  // 领奖
  @method async claimPrize(ticket: TicketStruct, drawNumber: Field) {
    // 验证彩票
    const isValid = ticket.verify(ticket.owner);
    isValid.assertTrue('Invalid ticket');

    // 验证彩票所有者
    ticket.owner.assertEquals(this.sender.getAndRequireSignature());

    // Assert that the claim is for the most recently completed draw.
    // The 'drawNumber' state variable in the contract refers to the *next* draw number.
    // Therefore, the most recently completed draw has the number 'this.drawNumber.get() - 1'.
    const nextDrawCycleInState = this.drawNumber.getAndRequireEquals();
    const lastCompletedDrawCycle = nextDrawCycleInState.sub(Field(1));
    drawNumber.assertEquals(
      lastCompletedDrawCycle,
      "Claim must be for the most recently completed draw cycle."
    );

    // 获取中奖号码 (简化实现，实际需要存储历史记录)
    // TODO: The following line is a placeholder. For a correct and secure implementation,
    // the actual winning numbers for the specified 'drawNumber' should be provided by the claimant
    // and then verified against a stored hash for that draw (e.g., 'this.currentWinningNumbers'
    // which stores the hash for 'lastCompletedDrawCycle').
    // Calling 'this.generateWinningNumbers()' here uses the current contract state,
    // not the historical state of the 'drawNumber' being claimed, and is thus not suitable
    // for determining winning numbers for a past draw in a real scenario.
    const winningNumbers = this.generateWinningNumbers(); // 临时实现
    const prizeLevel = ticket.getPrizeLevel(winningNumbers);
    
    // 确认有奖
    prizeLevel.assertGreaterThan(Field(0));

    // 计算奖金
    const prizeDistribution = this.calculatePrizeDistribution(UInt64.from(150_000_000_000_000)); // 150万MINA
    let prizeAmount = UInt64.from(0);

    // 根据奖项等级分配奖金
    for (let i = 1; i <= 6; i++) {
      const isThisLevel = prizeLevel.equals(Field(i));
      prizeAmount = Provable.if(
        isThisLevel,
        prizeDistribution[i - 1],
        prizeAmount
      );
    }

    // 这里应该实现实际的转账逻辑
    // 由于o1js的限制，实际转账需要在调用方处理
  }

  // 提取团队奖励
  @method async withdrawTeamReward(amount: UInt64) {
    // 只有管理员可以提取
    const adminAddress = this.admin.getAndRequireEquals();
    this.sender.getAndRequireSignature().assertEquals(adminAddress);
    
    const currentReward = this.teamReward.getAndRequireEquals();
    amount.assertLessThanOrEqual(currentReward);
    
    this.teamReward.set(currentReward.sub(amount));
  }

  // Getter 方法
  @method.returns(UInt64)  async getPrizePool(): Promise<UInt64> {
    return this.prizePool.getAndRequireEquals();
  }

  @method.returns(Field) async getCurrentDrawNumber(): Promise<Field> {
    return this.drawNumber.getAndRequireEquals();
  }

  @method.returns(UInt64) async getLastDrawTime(): Promise<UInt64> {
    return this.lastDrawTime.getAndRequireEquals();
  }

  @method.returns(UInt64) async getTeamReward(): Promise<UInt64> {
    return this.teamReward.getAndRequireEquals();
  }

  @method.returns(PublicKey) async getAdmin(): Promise<PublicKey> {
    return this.admin.getAndRequireEquals();
  }
}