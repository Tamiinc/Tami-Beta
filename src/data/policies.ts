export type PolicyDocumentId = 'terms' | 'privacy';

export interface PolicyMetadataRow {
  label: string;
  value: string;
}

export interface PolicyArticle {
  title: string;
  paragraphs: string[];
  bullets?: string[];
  ordered?: string[];
  closing?: string[];
}

export interface PolicyChapter {
  id: string;
  title: string;
  articles: PolicyArticle[];
}

export interface PolicyDocument {
  id: PolicyDocumentId;
  brandTitle: string;
  title: string;
  subtitle: string;
  versionBadge: string;
  metadata: PolicyMetadataRow[];
  chapters: PolicyChapter[];
  declarationTitle: string;
  declarationLines: string[];
  declarationMotto: string;
}

export const TERMS_OF_SERVICE_DOC: PolicyDocument = {
  id: 'terms',
  brandTitle: 'TAMI CHAT',
  title: 'ĐIỀU KHOẢN DỊCH VỤ VÀ CHÍNH SÁCH SỬ DỤNG',
  subtitle: 'TERMS OF SERVICE & ACCEPTABLE USE POLICY',
  versionBadge: 'PHIÊN BẢN 27.0 – OFFICIAL RELEASE',
  metadata: [
    { label: 'Tên nền tảng', value: 'Tami Chat' },
    { label: 'Đơn vị phát triển', value: 'Tami Inc.' },
    { label: 'Phiên bản chính sách', value: '27.0' },
    { label: 'Ngày ban hành', value: '05/12/2026' },
    { label: 'Ngày hiệu lực dự kiến', value: '05/12/2026' },
    { label: 'Ngôn ngữ', value: 'Tiếng Việt' },
    { label: 'Email hỗ trợ', value: 'tami.inc.os@gmail.com' },
    { label: 'Hệ sinh thái', value: 'TamiOS 27.0' },
    { label: 'Công nghệ bảo mật thương hiệu', value: 'TimeSO™' },
  ],
  chapters: [
    {
      id: 'tos-ch-1',
      title: 'CHƯƠNG I. GIỚI THIỆU CHUNG',
      articles: [
        {
          title: 'ĐIỀU 1. GIỚI THIỆU VỀ TAMI CHAT',
          paragraphs: [
            'Tami Chat là nền tảng giao tiếp trực tuyến thuộc hệ sinh thái công nghệ Tami Inc., được phát triển nhằm cung cấp môi trường kết nối, trao đổi thông tin và tương tác giữa người dùng.',
            'Tami Chat hướng đến việc xây dựng một nền tảng giao tiếp hiện đại, thuận tiện, bảo mật và đáng tin cậy, đồng thời không ngừng cải tiến trải nghiệm sử dụng thông qua các công nghệ mới.',
            'Các dịch vụ và tính năng của Tami Chat có thể bao gồm:',
          ],
          bullets: [
            'Đăng ký và quản lý tài khoản.',
            'Nhắn tin và trao đổi thông tin.',
            'Quản lý hồ sơ người dùng.',
            'Xác minh tài khoản Tami Verified.',
            'Quản lý trạng thái và phiên đăng nhập.',
            'Các tính năng bảo mật tài khoản.',
            'Các tính năng trí tuệ nhân tạo nếu được triển khai.',
            'Các dịch vụ và tiện ích khác thuộc hệ sinh thái Tami Inc.',
          ],
          closing: [
            'Tami Inc. có thể bổ sung, thay đổi hoặc nâng cấp tính năng nhằm cải thiện chất lượng dịch vụ.',
          ],
        },
        {
          title: 'ĐIỀU 2. MỤC ĐÍCH CỦA CHÍNH SÁCH',
          paragraphs: ['Chính sách này được xây dựng nhằm:'],
          ordered: [
            'Thiết lập quy tắc sử dụng Tami Chat.',
            'Bảo vệ quyền và lợi ích hợp pháp của người dùng.',
            'Xác định trách nhiệm của Tami Inc. và người sử dụng.',
            'Bảo vệ tài khoản và thông tin cá nhân.',
            'Ngăn chặn các hành vi lạm dụng nền tảng.',
            'Duy trì môi trường giao tiếp an toàn, văn minh.',
            'Quy định quy trình xử lý vi phạm và khiếu nại.',
          ],
        },
        {
          title: 'ĐIỀU 3. PHẠM VI ÁP DỤNG',
          paragraphs: ['Chính sách áp dụng đối với tất cả cá nhân sử dụng Tami Chat, bao gồm:'],
          bullets: [
            'Người đăng ký tài khoản.',
            'Người đã có tài khoản.',
            'Người sử dụng ứng dụng hoặc website.',
            'Người sử dụng các dịch vụ liên kết.',
            'Người tham gia chương trình xác minh.',
            'Người sử dụng tính năng AI và các tiện ích khác.',
          ],
          closing: [
            'Các điều khoản bổ sung riêng cho từng dịch vụ sẽ được áp dụng đồng thời nếu không mâu thuẫn với chính sách này.',
          ],
        },
      ],
    },
    {
      id: 'tos-ch-2',
      title: 'CHƯƠNG II. ĐĂNG KÝ VÀ QUẢN LÝ TÀI KHOẢN',
      articles: [
        {
          title: 'ĐIỀU 4. ĐIỀU KIỆN ĐĂNG KÝ',
          paragraphs: ['Người dùng phải đáp ứng các yêu cầu sau:'],
          ordered: [
            'Cung cấp thông tin đăng ký trung thực.',
            'Không sử dụng danh tính giả mạo nhằm lừa đảo.',
            'Đáp ứng yêu cầu về độ tuổi theo pháp luật và điều kiện của dịch vụ.',
            'Có sự đồng ý của người đại diện hợp pháp khi pháp luật yêu cầu.',
            'Không sử dụng tài khoản cho các hoạt động trái pháp luật.',
          ],
          closing: [
            'Tami Inc. có thể yêu cầu xác minh thông tin trong những trường hợp cần thiết để bảo vệ người dùng và hệ thống.',
          ],
        },
        {
          title: 'ĐIỀU 5. THÔNG TIN TÀI KHOẢN',
          paragraphs: [
            'Người dùng có trách nhiệm duy trì tính chính xác của thông tin tài khoản.',
            'Các thông tin có thể bao gồm:',
          ],
          bullets: [
            'Tên hiển thị.',
            'Địa chỉ email.',
            'Ảnh đại diện.',
            'Thông tin hồ sơ.',
            'Thông tin xác minh.',
            'Các thông tin khác do người dùng chủ động cung cấp.',
          ],
          closing: [
            'Người dùng không được cố ý sử dụng thông tin của cá nhân khác khi chưa có quyền hợp pháp.',
          ],
        },
        {
          title: 'ĐIỀU 6. BẢO VỆ TÀI KHOẢN',
          paragraphs: ['Người dùng có trách nhiệm:'],
          ordered: [
            'Bảo vệ mật khẩu.',
            'Không chia sẻ mã OTP.',
            'Không cung cấp mã xác thực cho người lạ.',
            'Kiểm tra hoạt động đăng nhập bất thường.',
            'Đăng xuất khỏi thiết bị không còn sử dụng.',
            'Thông báo khi phát hiện tài khoản bị truy cập trái phép.',
          ],
          closing: [
            'Tami Inc. khuyến nghị người dùng sử dụng mật khẩu mạnh và các phương thức bảo vệ bổ sung khi được hỗ trợ.',
          ],
        },
        {
          title: 'ĐIỀU 7. KHÔI PHỤC TÀI KHOẢN',
          paragraphs: [
            'Người dùng có thể gửi yêu cầu khôi phục tài khoản thông qua các phương thức hỗ trợ chính thức.',
            'Tami Inc. có thể yêu cầu thông tin cần thiết để xác định quyền sở hữu tài khoản.',
            'Việc khôi phục chỉ được thực hiện khi hoàn thành các bước xác minh phù hợp.',
            'Tami Inc. không bảo đảm có thể khôi phục mọi tài khoản nếu người dùng không chứng minh được quyền sở hữu hợp lệ hoặc tài khoản đã bị xóa vĩnh viễn.',
          ],
        },
      ],
    },
    {
      id: 'tos-ch-3',
      title: 'CHƯƠNG III. QUY TẮC SỬ DỤNG HỢP LỆ VÀ HÀNH VI CẤM',
      articles: [
        {
          title: 'ĐIỀU 8. NGUYÊN TẮC ỨNG XỬ CHUNG',
          paragraphs: [
            'Người dùng cam kết giao tiếp tôn trọng, lịch sự, tuân thủ pháp luật và chuẩn mực đạo đức cộng đồng khi sử dụng Tami Chat.',
            'Mọi hành vi xâm phạm quyền riêng tư, danh dự, uy tín hoặc an toàn của người khác đều không được chấp nhận trên nền tảng.',
          ],
        },
        {
          title: 'ĐIỀU 9. CÁC HÀNH VI BỊ NGHIÊM CẤM',
          paragraphs: ['Người dùng không được thực hiện các hành vi sau trên Tami Chat:'],
          ordered: [
            'Phát tán nội dung vi phạm pháp luật, kích động bạo lực, thù hận hoặc phân biệt đối xử.',
            'Quấy rối, đe dọa, bôi nhọ, xâm phạm đời tư hoặc bắt nạt người dùng khác.',
            'Giả mạo cá nhân, tổ chức, nhân viên Tami Inc. hoặc sử dụng huy hiệu Tami Verified giả mạo.',
            'Phát tán mã độc, virus, phần mềm gián điệp, đường dẫn lừa đảo (phishing) hoặc nội dung gian lận tài chính.',
            'Gửi tin nhắn rác (spam), tin nhắn tự động hàng loạt hoặc sử dụng công cụ tự động hóa trái phép.',
            'Khai thác lỗ hổng, tấn công từ chối dịch vụ (DoS/DDoS) hoặc truy cập trái phép vào hệ thống.',
          ],
        },
        {
          title: 'ĐIỀU 10. NỘI DUNG NGƯỜI DÙNG',
          paragraphs: [
            'Người dùng chịu hoàn toàn trách nhiệm về văn bản, hình ảnh, âm thanh, video, tệp đính kèm và liên kết do mình gửi hoặc đăng tải.',
            'Người dùng bảo đảm có đầy đủ quyền sở hữu hoặc quyền sử dụng hợp pháp đối với nội dung chia sẻ trên nền tảng.',
          ],
        },
      ],
    },
    {
      id: 'tos-ch-4',
      title: 'CHƯƠNG IV. TIN NHẮN, NHÓM TRÒ CHUYỆN VÀ CUỘC GỌI',
      articles: [
        {
          title: 'ĐIỀU 11. DỊCH VỤ NHẮN TIN VÀ ĐÍNH KÈM',
          paragraphs: [
            'Tami Chat cung cấp tính năng nhắn tin trực tiếp, nhắn tin nhóm, chia sẻ tệp tin, phương tiện và tin nhắn tự hủy theo cấu hình người dùng.',
            'Người dùng có thể sử dụng quyền thu hồi, chỉnh sửa hoặc đặt thời gian tự hủy theo cơ chế kỹ thuật hỗ trợ của từng loại hội thoại.',
          ],
        },
        {
          title: 'ĐIỀU 12. QUẢN LÝ NHÓM VÀ CỘNG ĐỒNG',
          paragraphs: [
            'Trưởng nhóm và quản trị viên nhóm có quyền mời, phê duyệt, giới hạn quyền gửi tin hoặc xóa thành viên khỏi nhóm theo quy tắc phân quyền của hệ thống.',
            'Quản trị viên nhóm có trách nhiệm kiểm soát môi trường giao tiếp trong nhóm không vi phạm Điều khoản dịch vụ.',
          ],
        },
        {
          title: 'ĐIỀU 13. CUỘC GỌI THOẠI VÀ VIDEO',
          paragraphs: [
            'Người dùng không được sử dụng tính năng gọi thoại hoặc gọi video để quấy rối, ghi âm trái phép hoặc truyền phát nội dung vi phạm pháp luật.',
            'Chất lượng cuộc gọi có thể phụ thuộc vào đường truyền mạng, thiết bị đầu cuối và dịch vụ hạ tầng truyền thông thời gian thực.',
          ],
        },
      ],
    },
    {
      id: 'tos-ch-5',
      title: 'CHƯƠNG V. CHƯƠNG TRÌNH XÁC MINH TAMI VERIFIED',
      articles: [
        {
          title: 'ĐIỀU 14. MỤC ĐÍCH CỦA TAMI VERIFIED',
          paragraphs: [
            'Chương trình Tami Verified giúp nhận diện tài khoản chính chủ của cá nhân, tổ chức và doanh nghiệp đáng tin cậy trên hệ sinh thái TamiOS 27.0.',
          ],
        },
        {
          title: 'ĐIỀU 15. ĐIỀU KIỆN VÀ QUY TRÌNH CẤP HUY HIỆU',
          paragraphs: ['Quy trình xác minh bao gồm các bước chính thức:'],
          ordered: [
            'Đăng ký yêu cầu xác minh (cá nhân hoặc doanh nghiệp) thông qua cổng Tami Verified.',
            'Khởi tạo mã kích hoạt một lần (Activation Code) hoặc mã QR có chữ ký bảo mật giới hạn thời gian.',
            'Kích hoạt mã hợp lệ để gửi hồ sơ vào hàng đợi kiểm duyệt.',
            'Quản trị viên hệ thống thẩm định tính xác thực và phê duyệt hoặc từ chối có lưu vết kiểm toán.',
          ],
        },
        {
          title: 'ĐIỀU 16. THU HỒI XÁC MINH',
          paragraphs: [
            'Tami Inc. có quyền thu hồi trạng thái xác minh hoặc vô hiệu hóa mã kích hoạt bất cứ lúc nào nếu phát hiện gian lận thông tin, chuyển nhượng tài khoản trái phép, mạo danh hoặc vi phạm nghiêm trọng chính sách.',
          ],
        },
      ],
    },
    {
      id: 'tos-ch-6',
      title: 'CHƯƠNG VI. CÔNG NGHỆ BẢO MẬT TimeSO™ VÀ AN TOÀN HỆ THỐNG',
      articles: [
        {
          title: 'ĐIỀU 17. KIẾN TRÚC BẢO MẬT TimeSO™',
          paragraphs: [
            'Hệ sinh thái TamiOS 27.0 tích hợp lớp bảo mật thương hiệu TimeSO™ nhằm bảo vệ phiên đăng nhập, xác thực mã QR một lần, chống phát lại yêu cầu (anti-replay) và kiểm soát truy cập theo vai trò (RBAC).',
          ],
        },
        {
          title: 'ĐIỀU 18. BẢO VỆ QUYỀN TRUY CẬP TỆP TIN VÀ PHƯƠNG TIỆN',
          paragraphs: [
            'Tài nguyên phương tiện và tệp tin riêng tư được kiểm tra quyền sở hữu và phạm vi hội thoại trước khi cấp quyền tải xuống, thay thế phiên bản hoặc thu hồi.',
          ],
        },
        {
          title: 'ĐIỀU 19. TRÁCH NHIỆM BÁO CÁO LỖ HỔNG',
          paragraphs: [
            'Mọi hành vi thử nghiệm xâm nhập khi chưa được ủy quyền đều bị nghiêm cấm. Nếu phát hiện sự cố bảo mật, người dùng vui lòng thông báo qua email tami.inc.os@gmail.com.',
          ],
        },
      ],
    },
    {
      id: 'tos-ch-7',
      title: 'CHƯƠNG VII. TÍNH NĂNG TRÍ TUỆ NHÂN TẠO (TAMI INTELLIGENCE)',
      articles: [
        {
          title: 'ĐIỀU 20. PHẠM VI HỖ TRỢ CỦA TRÍ TUỆ NHÂN TẠO',
          paragraphs: [
            'Các tính năng trí tuệ nhân tạo trong Tami Chat (nếu được kích hoạt) đóng vai trò công cụ hỗ trợ soạn thảo, tóm tắt, dịch thuật và tương tác thông minh.',
          ],
        },
        {
          title: 'ĐIỀU 21. GIỚI HẠN TRÁCH NHIỆM NỘI DUNG AI',
          paragraphs: [
            'Phản hồi do AI tạo ra chỉ mang tính tham khảo, không thay thế tư vấn pháp lý, y tế, tài chính hoặc chuyên môn chính thức. Người dùng cần tự kiểm chứng trước khi áp dụng.',
          ],
        },
        {
          title: 'ĐIỀU 22. CẤM LẠM DỤNG TÍNH NĂNG AI',
          paragraphs: [
            'Không được sử dụng AI trên Tami Chat để tạo nội dung lừa đảo, mã độc, bôi nhọ danh dự, vi phạm bản quyền hoặc vượt qua các cơ chế an toàn hệ thống.',
          ],
        },
      ],
    },
    {
      id: 'tos-ch-8',
      title: 'CHƯƠNG VIII. SỞ HỮU TRÍ TUỆ VÀ THƯƠNG HIỆU',
      articles: [
        {
          title: 'ĐIỀU 23. QUYỀN SỞ HỮU CỦA TAMI INC.',
          paragraphs: [
            'Tên thương hiệu Tami Chat, Tami ID™, TamiOS 27.0, TimeSO™, Tami Verified, giao diện người dùng, biểu tượng, mã nguồn và tài liệu liên quan thuộc quyền sở hữu hợp pháp của Tami Inc.',
          ],
        },
        {
          title: 'ĐIỀU 24. GIỚI HẠN SỬ DỤNG THƯƠNG HIỆU',
          paragraphs: [
            'Người dùng không được sao chép, dịch ngược, phân phối lại, sửa đổi hoặc sử dụng thương hiệu của Tami Inc. cho mục đích thương mại khi chưa có văn bản chấp thuận.',
          ],
        },
        {
          title: 'ĐIỀU 25. BẢO VỆ BẢN QUYỀN',
          paragraphs: [
            'Tami Inc. tôn trọng quyền sở hữu trí tuệ của bên thứ ba và sẽ xem xét gỡ bỏ nội dung vi phạm bản quyền khi nhận được yêu cầu hợp lệ qua tami.inc.os@gmail.com.',
          ],
        },
      ],
    },
    {
      id: 'tos-ch-9',
      title: 'CHƯƠNG IX. XỬ LÝ VI PHẠM, TẠM KHÓA VÀ CHẤM DỨT DỊCH VỤ',
      articles: [
        {
          title: 'ĐIỀU 26. CÁC BIỆN PHÁP XỬ LÝ VI PHẠM',
          paragraphs: ['Tùy mức độ vi phạm, Tami Inc. có thể áp dụng một hoặc nhiều biện pháp sau:'],
          ordered: [
            'Cảnh báo hoặc nhắc nhở trực tiếp trong tài khoản.',
            'Xóa bỏ hoặc ẩn nội dung vi phạm.',
            'Giới hạn tạm thời quyền gửi tin nhắn, đăng bài hoặc tạo nhóm.',
            'Thu hồi trạng thái Tami Verified.',
            'Tạm khóa hoặc chấm dứt vĩnh viễn tài khoản.',
          ],
        },
        {
          title: 'ĐIỀU 27. BÁO CÁO VI PHẠM VÀ KHIẾU NẠI',
          paragraphs: [
            'Người dùng có quyền báo cáo tài khoản/nội dung vi phạm hoặc gửi khiếu nại quyết định xử lý về địa chỉ email tami.inc.os@gmail.com trong thời hạn hợp lý để được rà soát lại.',
          ],
        },
        {
          title: 'ĐIỀU 28. CHẤM DỨT SỬ DỤNG TỪ PHÍA NGƯỜI DÙNG',
          paragraphs: [
            'Người dùng có quyền ngừng sử dụng dịch vụ hoặc yêu cầu xóa tài khoản theo hướng dẫn bảo mật tài khoản của hệ thống.',
          ],
        },
      ],
    },
    {
      id: 'tos-ch-10',
      title: 'CHƯƠNG X. BẢO TRÌ, CẬP NHẬT VÀ GIÁN ĐOẠN DỊCH VỤ',
      articles: [
        {
          title: 'ĐIỀU 29. NÂNG CẤP VÀ CẬP NHẬT HỆ THỐNG',
          paragraphs: [
            'Tami Inc. có thể phát hành bản cập nhật phần mềm, vá lỗi bảo mật hoặc cải tiến tính năng cho Tami Chat và TamiOS 27.0 mà không cần thông báo trước trong các tình huống khẩn cấp.',
          ],
        },
        {
          title: 'ĐIỀU 30. BẢO TRÌ VÀ SỰ CỐ BẤT KHẢ KHÁNG',
          paragraphs: [
            'Dịch vụ có thể tạm thời gián đoạn để bảo trì kỹ thuật hoặc do các sự kiện bất khả kháng như thiên tai, mất điện diện rộng, sự cố hạ tầng viễn thông hoặc tấn công mạng quy mô lớn.',
          ],
        },
      ],
    },
    {
      id: 'tos-ch-11',
      title: 'CHƯƠNG XI. GIỚI HẠN TRÁCH NHIỆM VÀ BỒI THƯỜNG',
      articles: [
        {
          title: 'ĐIỀU 31. TỪ CHỐI BẢO ĐẢM TUYỆT ĐỐI',
          paragraphs: [
            'Tami Chat được cung cấp trên nguyên tắc “nguyên trạng” và “theo khả năng sẵn có”. Tami Inc. nỗ lực duy trì ổn định tối đa nhưng không bảo đảm dịch vụ hoàn toàn không bao giờ gián đoạn.',
          ],
        },
        {
          title: 'ĐIỀU 32. GIỚI HẠN TRÁCH NHIỆM PHÁP LÝ',
          paragraphs: [
            'Trong phạm vi pháp luật cho phép, Tami Inc. không chịu trách nhiệm đối với thiệt hại gián tiếp phát sinh từ việc người dùng để lộ thông tin đăng nhập, mã OTP hoặc giao dịch ngoài nền tảng.',
          ],
        },
        {
          title: 'ĐIỀU 33. LIÊN KẾT BÊN THỨ BA',
          paragraphs: [
            'Nền tảng có thể chứa liên kết đến trang web hoặc dịch vụ của bên thứ ba. Tami Inc. không kiểm soát và không chịu trách nhiệm về nội dung hay chính sách của bên thứ ba đó.',
          ],
        },
        {
          title: 'ĐIỀU 34. NGHĨA VỤ BỒI HOÀN',
          paragraphs: [
            'Người dùng đồng ý chịu trách nhiệm đối với mọi khiếu nại, tổn thất hợp pháp phát sinh trực tiếp từ hành vi cố ý vi phạm Điều khoản dịch vụ hoặc pháp luật của chính mình.',
          ],
        },
      ],
    },
    {
      id: 'tos-ch-12',
      title: 'CHƯƠNG XII. SỬA ĐỔI ĐIỀU KHOẢN, LUẬT ÁP DỤNG VÀ HIỆU LỰC',
      articles: [
        {
          title: 'ĐIỀU 35. THAY ĐỔI CHÍNH SÁCH',
          paragraphs: [
            'Tami Inc. có quyền cập nhật Điều khoản dịch vụ và Chính sách sử dụng theo định kỳ hoặc khi có thay đổi pháp luật, công nghệ. Phiên bản mới sẽ công bố kèm ngày hiệu lực rõ ràng.',
          ],
        },
        {
          title: 'ĐIỀU 36. THÔNG BÁO CẬP NHẬT',
          paragraphs: [
            'Khi có thay đổi trọng yếu, Tami Inc. sẽ thông báo qua giao diện ứng dụng, Tami ID™ hoặc email liên hệ để người dùng kịp thời nắm bắt.',
          ],
        },
        {
          title: 'ĐIỀU 37. LUẬT ÁP DỤNG VÀ GIẢI QUYẾT TRANH CHẤP',
          paragraphs: [
            'Mọi tranh chấp phát sinh liên quan đến việc sử dụng Tami Chat trước hết được giải quyết thông qua thương lượng, hòa giải trên tinh thần hợp tác; trường hợp không đạt thỏa thuận sẽ xử lý theo quy định pháp luật hiện hành.',
          ],
        },
        {
          title: 'ĐIỀU 38. TÍNH ĐỘC LẬP CỦA ĐIỀU KHOẢN',
          paragraphs: [
            'Nếu bất kỳ điều khoản nào bị cơ quan có thẩm quyền tuyên vô hiệu, các điều khoản còn lại vẫn giữ nguyên hiệu lực thi hành.',
          ],
        },
        {
          title: 'ĐIỀU 39. THÔNG TIN LIÊN HỆ CHÍNH THỨC VÀ HIỆU LỰC',
          paragraphs: [
            'Chính sách phiên bản 27.0 chính thức có hiệu lực từ ngày 05/12/2026. Mọi câu hỏi, góp ý hoặc yêu cầu hỗ trợ xin gửi về địa chỉ email chính thức: tami.inc.os@gmail.com.',
          ],
        },
      ],
    },
  ],
  declarationTitle: 'TUYÊN BỐ CHÍNH THỨC',
  declarationLines: [
    'Tami Inc. cam kết vận hành Tami Chat trên nền tảng hệ sinh thái TamiOS 27.0 với tinh thần minh bạch, tôn trọng pháp luật và đặt an toàn người dùng lên hàng đầu thông qua công nghệ bảo mật TimeSO™.',
  ],
  declarationMotto: 'TAMI CHAT – CONNECTING PEOPLE, BUILDING THE FUTURE.',
};

export const PRIVACY_POLICY_DOC: PolicyDocument = {
  id: 'privacy',
  brandTitle: 'TAMI CHAT',
  title: 'CHÍNH SÁCH QUYỀN RIÊNG TƯ',
  subtitle: 'PRIVACY POLICY – DATA PROTECTION & TimeSO™ SECURITY',
  versionBadge: 'OFFICIAL RELEASE – VERSION 27.0',
  metadata: [
    { label: 'Tên nền tảng', value: 'Tami Chat' },
    { label: 'Đơn vị phát triển', value: 'Tami Inc.' },
    { label: 'Phiên bản chính sách', value: '27.0' },
    { label: 'Ngày ban hành', value: '05/12/2026' },
    { label: 'Ngày hiệu lực dự kiến', value: '05/12/2026' },
    { label: 'Phạm vi áp dụng', value: 'Website, ứng dụng và các dịch vụ của Tami Chat / Tami Inc.' },
    { label: 'Email hỗ trợ', value: 'tami.inc.os@gmail.com' },
    { label: 'Hệ sinh thái', value: 'TamiOS 27.0' },
    { label: 'Công nghệ bảo mật thương hiệu', value: 'TimeSO™' },
  ],
  chapters: [
    {
      id: 'pp-ch-1',
      title: 'CHƯƠNG I. QUY ĐỊNH CHUNG VÀ CAM KẾT RIÊNG TƯ',
      articles: [
        {
          title: 'ĐIỀU 1. MỤC ĐÍCH CỦA CHÍNH SÁCH QUYỀN RIÊNG TƯ',
          paragraphs: [
            'Chính sách quyền riêng tư này giải thích minh bạch cách Tami Inc. thu thập, sử dụng, lưu trữ, bảo vệ và xóa bỏ dữ liệu khi bạn truy cập website, ứng dụng và các dịch vụ thuộc Tami Chat.',
          ],
        },
        {
          title: 'ĐIỀU 2. ĐỐI TƯỢNG VÀ PHẠM VI ÁP DỤNG',
          paragraphs: [
            'Áp dụng cho toàn bộ người dùng đăng ký Tami ID™, người sử dụng tính năng nhắn tin, cuộc gọi, chia sẻ phương tiện, xác minh tài khoản Tami Verified và các tiện ích trên hệ sinh thái TamiOS 27.0.',
          ],
        },
      ],
    },
    {
      id: 'pp-ch-2',
      title: 'CHƯƠNG II. DỮ LIỆU CHÚNG TÔI THU THẬP',
      articles: [
        {
          title: 'ĐIỀU 3. THÔNG TIN DO NGƯỜI DÙNG CHỦ ĐỘNG CUNG CẤP',
          paragraphs: ['Khi đăng ký và sử dụng dịch vụ, bạn có thể cung cấp:'],
          bullets: [
            'Tên hiển thị, tên người dùng (@username), địa chỉ email và ảnh đại diện.',
            'Nội dung hồ sơ, tiểu sử, cài đặt hiển thị và cấu hình riêng tư.',
            'Hồ sơ xác minh tài khoản (cá nhân hoặc tên pháp lý doanh nghiệp nếu đăng ký Tami Verified).',
            'Thông tin liên hệ hỗ trợ khi gửi yêu cầu qua email tami.inc.os@gmail.com.',
          ],
        },
        {
          title: 'ĐIỀU 4. DỮ LIỆU KỸ THUẬT VÀ PHIÊN ĐĂNG NHẬP',
          paragraphs: [
            'Hệ thống ghi nhận tối thiểu dữ liệu kỹ thuật cần thiết để bảo vệ tài khoản và vận hành ổn định, bao gồm mã định danh phiên, loại thiết bị, trình duyệt, trạng thái trực tuyến (theo cài đặt quyền riêng tư của bạn) và nhật ký bảo mật chống truy cập trái phép.',
          ],
        },
      ],
    },
    {
      id: 'pp-ch-3',
      title: 'CHƯƠNG III. MỤC ĐÍCH SỬ DỤNG DỮ LIỆU',
      articles: [
        {
          title: 'ĐIỀU 5. CUNG CẤP VÀ DUY TRÌ DỊCH VỤ',
          paragraphs: ['Dữ liệu được sử dụng để:'],
          ordered: [
            'Xác thực danh tính Tami ID™ và duy trì phiên đăng nhập an toàn.',
            'Chuyển tải tin nhắn, tệp đính kèm, bài viết và kết nối cuộc gọi thời gian thực.',
            'Thực thi cấu hình riêng tư do bạn lựa chọn (ẩn/hiện trạng thái, tìm kiếm qua email, danh sách chặn).',
            'Vận hành quy trình cấp phát và kiểm duyệt huy hiệu Tami Verified.',
          ],
        },
        {
          title: 'ĐIỀU 6. PHÒNG CHỐNG GIAN LẬN VÀ BẢO MẬT HỆ THỐNG',
          paragraphs: [
            'Phát hiện đăng nhập bất thường, ngăn chặn spam, chống phát lại mã QR kích hoạt và bảo vệ cộng đồng người dùng Tami Chat.',
          ],
        },
      ],
    },
    {
      id: 'pp-ch-4',
      title: 'CHƯƠNG IV. BẢO MẬT DỮ LIỆU VÀ CÔNG NGHỆ TimeSO™',
      articles: [
        {
          title: 'ĐIỀU 7. MÃ HÓA VÀ BẢO VỆ TRUYỀN TẢI',
          paragraphs: [
            'Tami Chat áp dụng truyền tải bảo mật HTTPS/TLS, cơ chế xác thực Firebase Auth kết hợp chữ ký và hàm băm mật mã TimeSO™ để bảo vệ thông tin tài khoản và khóa phiên.',
          ],
        },
        {
          title: 'ĐIỀU 8. KIỂM SOÁT TRUY CẬP NGHIÊM NGẶT',
          paragraphs: [
            'Dữ liệu người dùng được phân tách theo quyền truy cập; chỉ chủ sở hữu hoặc thành viên được ủy quyền trong hội thoại/nhóm mới có quyền truy cập nội dung và tệp tin tương ứng.',
          ],
        },
      ],
    },
    {
      id: 'pp-ch-5',
      title: 'CHƯƠNG V. NGUYÊN TẮC CHIA SẺ VÀ TIẾT LỘ THÔNG TIN',
      articles: [
        {
          title: 'ĐIỀU 9. KHÔNG BÁN DỮ LIỆU CÁ NHÂN',
          paragraphs: [
            'Tami Inc. tuyệt đối không bán, cho thuê hoặc trao đổi dữ liệu cá nhân của người dùng cho bên thứ ba phục vụ mục đích quảng cáo thương mại trái phép.',
          ],
        },
        {
          title: 'ĐIỀU 10. CÁC TRƯỜNG HỢP CHIA SẺ HỢP PHÁP',
          paragraphs: ['Thông tin chỉ được chia sẻ khi:'],
          bullets: [
            'Có sự đồng ý rõ ràng của chính người dùng.',
            'Cần thiết cho nhà cung cấp hạ tầng kỹ thuật (xác thực, lưu trữ đám mây, truyền thông cuộc gọi) tuân thủ bảo mật tương đương.',
            'Theo yêu cầu hợp pháp bằng văn bản của cơ quan nhà nước có thẩm quyền.',
          ],
        },
      ],
    },
    {
      id: 'pp-ch-6',
      title: 'CHƯƠNG VI. QUYỀN KIỂM SOÁT RIÊNG TƯ CỦA NGƯỜI DÙNG',
      articles: [
        {
          title: 'ĐIỀU 11. THIẾT LẬP HIỂN THỊ VÀ CHỐNG SAO CHÉP',
          paragraphs: [
            'Trong phần Cài đặt, bạn có quyền tùy chỉnh người được xem trạng thái hoạt động (Mọi người / Người theo dõi / Không ai), bật/tắt tìm kiếm qua Email, bật bảo vệ ảnh đại diện và quản lý danh sách tài khoản đã chặn.',
          ],
        },
        {
          title: 'ĐIỀU 12. QUYỀN XEM, CHỈNH SỬA VÀ XÓA DỮ LIỆU',
          paragraphs: [
            'Bạn có thể cập nhật thông tin hồ sơ trực tiếp trong ứng dụng hoặc gửi yêu cầu trích xuất, chỉnh sửa, xóa dữ liệu cá nhân qua email tami.inc.os@gmail.com.',
          ],
        },
      ],
    },
    {
      id: 'pp-ch-7',
      title: 'CHƯƠNG VII. LƯU TRỮ, THỜI HẠN VÀ TIN NHẮN TỰ HỦY',
      articles: [
        {
          title: 'ĐIỀU 13. THỜI HẠN LƯU TRỮ DỮ LIỆU',
          paragraphs: [
            'Dữ liệu tài khoản được lưu trữ trong thời gian bạn duy trì sử dụng dịch vụ hoặc theo thời hạn tối thiểu cần thiết để đáp ứng nghĩa vụ bảo mật, kiểm toán và giải quyết tranh chấp.',
          ],
        },
        {
          title: 'ĐIỀU 14. CƠ CHẾ DỌN DẸP TIN NHẮN TỰ HỦY',
          paragraphs: [
            'Đối với hội thoại bật chế độ tin nhắn tự hủy (24 giờ, 7 ngày, 30 ngày), hệ thống tự động thực hiện tác vụ dọn dẹp định kỳ để xóa tin nhắn và tệp đính kèm hết hạn khỏi máy chủ.',
          ],
        },
      ],
    },
    {
      id: 'pp-ch-8',
      title: 'CHƯƠNG VIII. COOKIE, BỘ NHỚ CỤC BỘ VÀ PWA',
      articles: [
        {
          title: 'ĐIỀU 15. LƯU TRỮ TRÊN THIẾT BỊ NGƯỜI DÙNG',
          paragraphs: [
            'Tami Chat sử dụng bộ nhớ cục bộ trình duyệt (LocalStorage / IndexedDB / Service Worker cache) nhằm ghi nhớ giao diện Sáng/Tối/Ban đêm, ngôn ngữ hiển thị, hiệu ứng Liquid Glass và tối ưu trải nghiệm ứng dụng PWA.',
          ],
        },
        {
          title: 'ĐIỀU 16. QUẢN LÝ BỘ NHỚ TRÌNH DUYỆT',
          paragraphs: [
            'Người dùng có thể xóa dữ liệu trang web hoặc thu hồi quyền lưu trữ bất cứ lúc nào trong phần cài đặt trình duyệt.',
          ],
        },
      ],
    },
    {
      id: 'pp-ch-9',
      title: 'CHƯƠNG IX. DỮ LIỆU XÁC MINH TAMI VERIFIED',
      articles: [
        {
          title: 'ĐIỀU 17. BẢO MẬT MÃ KÍCH HOẠT VÀ MÃ QR',
          paragraphs: [
            'Mã kích hoạt xác minh được tạo bằng bộ sinh số ngẫu nhiên an toàn (CSPRNG), chỉ lưu dưới dạng hàm băm mật mã một chiều và tự động vô hiệu sau khi sử dụng hoặc hết hạn.',
          ],
        },
        {
          title: 'ĐIỀU 18. HỒ SƠ THẨM ĐỊNH XÁC MINH',
          paragraphs: [
            'Thông tin xét duyệt chỉ hiển thị cho chính chủ tài khoản và quản trị viên được ủy quyền để phục vụ kiểm định tính xác thực và chống giả mạo.',
          ],
        },
      ],
    },
    {
      id: 'pp-ch-10',
      title: 'CHƯƠNG X. XỬ LÝ DỮ LIỆU KHI SỬ DỤNG TÍNH NĂNG AI',
      articles: [
        {
          title: 'ĐIỀU 19. DỮ LIỆU ĐẦU VÀO TRÍ TUỆ NHÂN TẠO',
          paragraphs: [
            'Nội dung bạn gửi cho trợ lý AI trên Tami Chat chỉ được xử lý để tạo câu trả lời theo yêu cầu của bạn trong phiên làm việc.',
          ],
        },
        {
          title: 'ĐIỀU 20. KHUYẾN NGHỊ KHÔNG CHIA SẺ DỮ LIỆU NHẠY CẢM',
          paragraphs: [
            'Người dùng được khuyến nghị không nhập mật khẩu, mã OTP, thông tin thẻ ngân hàng hoặc dữ liệu bí mật cá nhân vào khung tương tác AI.',
          ],
        },
      ],
    },
    {
      id: 'pp-ch-11',
      title: 'CHƯƠNG XI. BẢO VỆ QUYỀN RIÊNG TƯ CỦA TRẺ EM',
      articles: [
        {
          title: 'ĐIỀU 21. GIỚI HẠN ĐỘ TUỔI SỬ DỤNG',
          paragraphs: [
            'Tami Chat không chủ đích thu thập dữ liệu cá nhân từ trẻ em dưới độ tuổi tối thiểu theo quy định pháp luật nếu chưa có sự đồng ý và giám sát của cha mẹ hoặc người giám hộ hợp pháp.',
          ],
        },
        {
          title: 'ĐIỀU 22. XỬ LÝ KHI PHÁT HIỆN TÀI KHOẢN KHÔNG ĐỦ TUỔI',
          paragraphs: [
            'Nếu nhận được thông báo hợp lệ về tài khoản chưa đủ điều kiện độ tuổi, Tami Inc. sẽ nhanh chóng xác minh và áp dụng biện pháp khóa hoặc gỡ bỏ dữ liệu phù hợp.',
          ],
        },
      ],
    },
    {
      id: 'pp-ch-12',
      title: 'CHƯƠNG XII. CHUYỂN GIAO DỮ LIỆU VÀ CẬP NHẬT CHÍNH SÁCH',
      articles: [
        {
          title: 'ĐIỀU 23. LƯU TRỮ TRÊN HẠ TẦNG ĐÁM MÂY',
          paragraphs: [
            'Dữ liệu có thể được xử lý trên hệ thống máy chủ đám mây bảo mật đạt tiêu chuẩn kỹ thuật cao nhằm bảo đảm tốc độ truy cập và dự phòng an toàn toàn cầu.',
          ],
        },
        {
          title: 'ĐIỀU 24. ỨNG PHÓ SỰ CỐ BẢO MẬT DỮ LIỆU',
          paragraphs: [
            'Trong trường hợp xảy ra sự cố rò rỉ dữ liệu nghiêm trọng ảnh hưởng đến quyền lợi người dùng, Tami Inc. sẽ kịp thời cô lập rủi ro, khắc phục và thông báo minh bạch.',
          ],
        },
        {
          title: 'ĐIỀU 25. THAY ĐỔI CHÍNH SÁCH QUYỀN RIÊNG TƯ',
          paragraphs: [
            'Mọi cập nhật của Chính sách quyền riêng tư sẽ được công bố công khai trên Tami Chat kèm số phiên bản và ngày hiệu lực mới.',
          ],
        },
        {
          title: 'ĐIỀU 26. SỰ TIẾP TỤC SỬ DỤNG SAU KHI CẬP NHẬT',
          paragraphs: [
            'Việc bạn tiếp tục sử dụng Tami Chat sau ngày chính sách mới có hiệu lực đồng nghĩa với việc bạn đã đọc, hiểu và đồng ý với nội dung cập nhật.',
          ],
        },
      ],
    },
    {
      id: 'pp-ch-13',
      title: 'CHƯƠNG XIII. THÔNG TIN LIÊN HỆ VÀ ĐIỀU KHOẢN THI HÀNH',
      articles: [
        {
          title: 'ĐIỀU 27. KÊNH TIẾP NHẬN YÊU CẦU QUYỀN RIÊNG TƯ',
          paragraphs: [
            'Mọi thắc mắc, khiếu nại hoặc yêu cầu thực thi quyền đối với dữ liệu cá nhân, vui lòng liên hệ Bộ phận Bảo mật & Quyền riêng tư Tami Inc. qua email: tami.inc.os@gmail.com.',
          ],
        },
        {
          title: 'ĐIỀU 28. THỜI GIAN PHẢN HỒI',
          paragraphs: [
            'Tami Inc. tiếp nhận và phản hồi các yêu cầu hợp lệ về quyền riêng tư trong thời gian sớm nhất theo quy trình xác minh bảo mật chính chủ.',
          ],
        },
        {
          title: 'ĐIỀU 29. HIỆU LỰC THI HÀNH',
          paragraphs: [
            'Chính sách quyền riêng tư Phiên bản 27.0 – Official Release chính thức có hiệu lực kể từ ngày 05/12/2026 trên toàn hệ sinh thái TamiOS 27.0.',
          ],
        },
      ],
    },
  ],
  declarationTitle: 'TUYÊN BỐ QUYỀN RIÊNG TƯ',
  declarationLines: [
    'Tại Tami Inc., quyền riêng tư không phải tùy chọn bổ sung mà là nền tảng cốt lõi của mọi dòng mã trên Tami Chat và hệ sinh thái TamiOS 27.0 được bảo vệ bởi TimeSO™.',
  ],
  declarationMotto: 'TAMI CHAT – YOUR PRIVACY MATTERS.',
};

export const POLICY_DOCUMENTS: Record<PolicyDocumentId, PolicyDocument> = {
  terms: TERMS_OF_SERVICE_DOC,
  privacy: PRIVACY_POLICY_DOC,
};
